import { createHash } from 'node:crypto';
import { getSupabaseAdmin } from '../../supabaseAdmin.ts';
import type { HistoryDeps } from './historyRunner.ts';
import { StoreConflictError } from './paymentUpsert.ts';
import { AsaasClient } from './providerClients.ts';
import type {
  NewStatementLine,
  StatementDeps,
  StatementLineRecord,
  StatementResolution,
  StatementStore,
} from './statementRunner.ts';

/**
 * Camada de extrato no Supabase (service role). Toda consulta filtra por `tenant_id` e toda escrita
 * lista as colunas. A decisão de cada linha passa por `resolve_statement_line` (0012).
 */

const LINE_COLUMNS = 'id, line_key, import_id, resolution';
const ANTICIPATION_CODE = '7.5';
const DAY_MS = 86_400_000;

const shiftDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export class SupabaseStatementStore implements StatementStore {
  async getAccount(tenantId: string, accountId: string) {
    const { data, error } = await getSupabaseAdmin()
      .from('financial_accounts')
      .select('id, company_id, opening_balance_date')
      .eq('id', accountId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as { id: string; company_id: string; opening_balance_date: string | null } | null) ?? null;
  }

  async createImport(
    tenantId: string,
    input: { company_id: string; account_id: string; file_name: string; file_sha256: string; period_start: string; period_end: string }
  ): Promise<string> {
    const { data, error } = await getSupabaseAdmin()
      .from('bank_statement_imports')
      .insert({
        tenant_id: tenantId,
        company_id: input.company_id,
        account_id: input.account_id,
        file_name: input.file_name,
        file_format: 'api',
        file_sha256: input.file_sha256,
        period_start: input.period_start,
        period_end: input.period_end,
      })
      .select('id')
      .single();
    if (!error) return (data as { id: string }).id;
    if (error.code !== '23505') throw new Error(error.message);
    const found = await getSupabaseAdmin()
      .from('bank_statement_imports')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('account_id', input.account_id)
      .eq('file_sha256', input.file_sha256)
      .single();
    if (found.error) throw new Error(found.error.message);
    return (found.data as { id: string }).id;
  }

  async updateImport(tenantId: string, importId: string, patch: Parameters<StatementStore['updateImport']>[2]): Promise<void> {
    const columns: Record<string, unknown> = {
      total_lines: patch.total_lines,
      // As linhas da API não passam pelo casamento por aproximação: todas entram como sem correspondência
      unmatched_count: patch.total_lines,
      status: patch.status,
    };
    if (patch.source_balance !== undefined) columns.source_balance = patch.source_balance;
    if (patch.source_balance_date !== undefined) columns.source_balance_date = patch.source_balance_date;
    if (patch.source_opening_balance !== undefined) columns.source_opening_balance = patch.source_opening_balance;
    const { error } = await getSupabaseAdmin().from('bank_statement_imports').update(columns).eq('id', importId).eq('tenant_id', tenantId);
    if (error) throw new Error(error.message);
  }

  async recordCreated(tenantId: string, importId: string, transactionIds: string[]): Promise<void> {
    if (transactionIds.length === 0) return;
    const imports = () => getSupabaseAdmin().from('bank_statement_imports');
    const current = await imports().select('created_transaction_ids').eq('id', importId).eq('tenant_id', tenantId).single();
    if (current.error) throw new Error(current.error.message);
    const known = (current.data as { created_transaction_ids: string[] | null }).created_transaction_ids ?? [];
    const { error } = await imports()
      .update({ created_transaction_ids: [...new Set([...known, ...transactionIds])] })
      .eq('id', importId)
      .eq('tenant_id', tenantId);
    if (error) throw new Error(error.message);
  }

  /** Contagens por consulta própria: uma leitura comum para em mil linhas (spec 011). */
  async importStats(tenantId: string, importId: string): Promise<{ lines: number; resolved: number; nextIndex: number }> {
    const count = () =>
      getSupabaseAdmin()
        .from('reconciliation_items')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId)
        .eq('import_id', importId);
    const [all, open, top] = await Promise.all([
      count(),
      count().eq('resolution', 'pending'),
      getSupabaseAdmin()
        .from('reconciliation_items')
        .select('line_index')
        .eq('tenant_id', tenantId)
        .eq('import_id', importId)
        .order('line_index', { ascending: false })
        .limit(1),
    ]);
    const error = all.error ?? open.error ?? top.error;
    if (error) throw new Error(error.message);
    const highest = (top.data as Array<{ line_index: number }> | null)?.[0]?.line_index;
    return { lines: all.count ?? 0, resolved: (all.count ?? 0) - (open.count ?? 0), nextIndex: highest === undefined ? 0 : highest + 1 };
  }

  async findLines(tenantId: string, accountId: string, lineKeys: string[]): Promise<StatementLineRecord[]> {
    if (lineKeys.length === 0) return [];
    const { data, error } = await getSupabaseAdmin()
      .from('reconciliation_items')
      .select(LINE_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('account_id', accountId)
      .in('line_key', lineKeys);
    if (error) throw new Error(error.message);
    return (data ?? []) as StatementLineRecord[];
  }

  async insertLine(tenantId: string, line: NewStatementLine): Promise<StatementLineRecord> {
    const { data, error } = await getSupabaseAdmin()
      .from('reconciliation_items')
      .insert({
        tenant_id: tenantId,
        import_id: line.import_id,
        account_id: line.account_id,
        line_index: line.line_index,
        line_date: line.line_date,
        amount: line.amount,
        description: line.description,
        match_status: 'unmatched',
        line_key: line.line_key,
        operation_type: line.operation_type,
        counterparty_name: line.counterparty_name,
        source_type: line.source_type,
        payment_ref: line.payment_ref,
      })
      .select(LINE_COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return data as StatementLineRecord;
  }

  /** Várias linhas numa só gravação: entram todas ou nenhuma (spec 010). */
  async insertLines(tenantId: string, lines: NewStatementLine[]): Promise<void> {
    const { error } = await getSupabaseAdmin()
      .from('reconciliation_items')
      .insert(
        lines.map((line) => ({
          tenant_id: tenantId,
          import_id: line.import_id,
          account_id: line.account_id,
          line_index: line.line_index,
          line_date: line.line_date,
          amount: line.amount,
          description: line.description,
          match_status: 'unmatched',
          line_key: line.line_key,
          operation_type: line.operation_type,
          counterparty_name: line.counterparty_name,
          source_type: line.source_type,
          payment_ref: line.payment_ref,
        }))
      );
    if (error) throw new Error(error.message);
  }

  async findCategory(tenantId: string, companyId: string, code: string): Promise<string | null> {
    const { data, error } = await getSupabaseAdmin()
      .from('categories')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('company_id', companyId)
      .eq('code', code)
      .eq('is_active', true)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as { id: string } | null)?.id ?? null;
  }

  async ensureAnticipationCategory(tenantId: string, companyId: string): Promise<string | null> {
    const find = async () => {
      const { data, error } = await getSupabaseAdmin()
        .from('categories')
        .select('id, group_type, is_active')
        .eq('tenant_id', tenantId)
        .eq('company_id', companyId)
        .eq('code', ANTICIPATION_CODE)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data as { id: string; group_type: string; is_active: boolean } | null;
    };
    // O código em uso para outra coisa deixa a linha na fila, para o titular escolher
    const usable = (row: { id: string; group_type: string; is_active: boolean }) =>
      row.group_type === 'financial_movement' && row.is_active ? row.id : null;

    const existing = await find();
    if (existing) return usable(existing);

    const { error } = await getSupabaseAdmin()
      .from('categories')
      .insert({
        tenant_id: tenantId,
        company_id: companyId,
        parent_id: await this.findCategory(tenantId, companyId, '7.0'),
        code: ANTICIPATION_CODE,
        name: 'Antecipação de Recebíveis',
        group_type: 'financial_movement',
        direction: 'neutral',
        is_system: true,
      });
    if (error && error.code !== '23505') throw new Error(error.message);
    const created = await find();
    return created ? usable(created) : null;
  }

  async isLinked(tenantId: string, transactionId: string): Promise<boolean> {
    const { data, error } = await getSupabaseAdmin()
      .from('statement_line_links')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('transaction_id', transactionId)
      .limit(1);
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async hasManualEntry(tenantId: string, query: Parameters<StatementStore['hasManualEntry']>[1]): Promise<boolean> {
    const { data, error } = await getSupabaseAdmin()
      .from('transactions')
      .select('id, due_date, payment_date')
      .eq('tenant_id', tenantId)
      .eq('account_id', query.accountId)
      .eq('transaction_type', query.type)
      .eq('amount', query.amount)
      .neq('status', 'canceled')
      .is('external_source', null)
      .eq('off_statement', false);
    if (error) throw new Error(error.message);
    const from = shiftDays(query.date, -query.toleranceDays);
    const to = shiftDays(query.date, query.toleranceDays);
    const near = ((data ?? []) as Array<{ id: string; due_date: string; payment_date: string | null }>).filter((row) => {
      const date = row.payment_date ?? row.due_date;
      return date >= from && date <= to;
    });
    for (const row of near) {
      if (!(await this.isLinked(tenantId, row.id))) return true;
    }
    return false;
  }

  async moveToAccount(tenantId: string, transactionId: string, accountId: string): Promise<void> {
    const { error } = await getSupabaseAdmin()
      .from('transactions')
      .update({ account_id: accountId })
      .eq('id', transactionId)
      .eq('tenant_id', tenantId);
    if (error) throw new Error(error.message);
  }

  async resolve(tenantId: string, lineId: string, actions: StatementResolution): Promise<void> {
    // A função confere o dono pela própria linha; a consulta abaixo garante que ela é deste titular
    const owned = await getSupabaseAdmin().from('reconciliation_items').select('id').eq('id', lineId).eq('tenant_id', tenantId).maybeSingle();
    if (owned.error) throw new Error(owned.error.message);
    if (!owned.data) throw new Error('Linha do extrato não encontrada.');
    const { error } = await getSupabaseAdmin().rpc('resolve_statement_line', { p_item_id: lineId, p_actions: actions });
    if (error) {
      if (error.message.includes('uq_transactions_external')) throw new StoreConflictError();
      throw new Error(error.message);
    }
  }
}

export function createStatementDeps(history: HistoryDeps): StatementDeps {
  return {
    runs: history.runs,
    txStore: history.txStore,
    audit: history.audit,
    now: history.now,
    statements: new SupabaseStatementStore(),
    createStatementSource: (apiKey) => new AsaasClient(apiKey),
    loadCatalog: history.loadCatalog,
    hash: (text) => createHash('sha256').update(text).digest('hex'),
  };
}
