import { apiFetch, apiJson } from '../core/apiClient';
import { createTransactionsBatch } from '../core/repository';
import { getSupabaseClient, isSupabaseConfigured } from '../core/supabase';
import type { Category, FinancialAccount, Transaction } from '../core/types';
import { fetchAllRows } from '../core/pagination';
import { suggestOperationType } from './operationTypes';
import type { UndoLink, UndoTransaction } from './importUndo';
import {
  matchStatementLines,
  suggestSumMatches,
  summarizeMatches,
  type LineMatchResult,
  type ParsedStatement,
  type StatementLine,
} from './reconciliationEngine';
import type { StatementActions, PaymentSource } from './reconciliationPlan';
import { normalizeStatementText, selectNewLines, splitByStartDate } from './statementLines';
import { planLineRules, ruleCandidates, type NewStatementRule, type StatementRule } from './statementRules';
import type {
  AutomationStatus,
  BackupLogRow,
  BankStatementImport,
  HistoryImportKind,
  HistoryImportRun,
  EditablePreferences,
  IntegrationConnection,
  IntegrationConnectionConfig,
  IntegrationProvider,
  NotificationLogRow,
  NotificationPreferencesRow,
  OcrClassification,
  ReceiptDraft,
  ReconciliationItem,
  WebhookEventRow,
} from './types';

function requireSupabase() {
  if (!isSupabaseConfigured) {
    throw new Error('Este recurso exige o Supabase configurado (o modo sandbox não o suporta).');
  }
  const client = getSupabaseClient();
  if (!client) throw new Error('Cliente Supabase indisponível.');
  return client;
}

const num = (v: unknown) => Number(v ?? 0);

// ============================================================================
// Integrações & Webhooks (servidor — segredos nunca passam pelo navegador depois de salvos)
// ============================================================================
export async function fetchConnections(): Promise<{ connections: IntegrationConnection[]; baseUrl: string; serverIp?: string | null }> {
  return apiJson('/api/integrations/connections');
}

export async function createConnection(input: {
  provider: IntegrationProvider;
  label: string;
  company_id: string;
  account_id: string;
  signing_secret: string;
  api_access_token?: string;
  config: IntegrationConnectionConfig;
}): Promise<IntegrationConnection> {
  const res = await apiJson<{ connection: IntegrationConnection }>('/api/integrations/connections', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.connection;
}

// Sicoob (spec 010): o certificado e a senha vão uma vez ao servidor e nunca voltam
export interface SicoobConnectionInput {
  client_id: string;
  account_number: string;
  certificate_base64: string;
  certificate_password: string;
}

export async function createSicoobConnection(
  input: SicoobConnectionInput & { label: string; company_id: string; account_id: string }
): Promise<IntegrationConnection> {
  const res = await apiJson<{ connection: IntegrationConnection }>('/api/integrations/connections/sicoob', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.connection;
}

/** Campos vazios mantêm o que já está guardado. */
export async function replaceSicoobCertificate(id: string, input: Partial<SicoobConnectionInput>): Promise<IntegrationConnection> {
  const res = await apiJson<{ connection: IntegrationConnection }>(`/api/integrations/connections/${id}/sicoob`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return res.connection;
}

/** Consulta o saldo no banco; não grava nada. */
export async function testSicoobConnection(id: string): Promise<void> {
  await apiJson(`/api/integrations/connections/${id}/sicoob/test`, { method: 'POST', body: '{}' });
}

export async function updateConnection(
  id: string,
  patch: Partial<{
    label: string;
    status: 'active' | 'paused';
    account_id: string;
    config: IntegrationConnectionConfig;
    signing_secret: string;
    api_access_token: string;
    rotate_url: boolean;
  }>
): Promise<IntegrationConnection> {
  const res = await apiJson<{ connection: IntegrationConnection }>(`/api/integrations/connections/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return res.connection;
}

export async function deleteConnection(id: string): Promise<void> {
  await apiJson(`/api/integrations/connections/${id}`, { method: 'DELETE' });
}

export async function fetchWebhookEvents(connectionId?: string, source?: 'api' | 'webhook'): Promise<WebhookEventRow[]> {
  const params = new URLSearchParams({ limit: '100' });
  if (connectionId) params.set('connection_id', connectionId);
  if (source) params.set('source', source);
  const qs = `?${params.toString()}`;
  const res = await apiJson<{ events: WebhookEventRow[] }>(`/api/integrations/events${qs}`);
  return res.events;
}

export async function reprocessEvent(eventId: string): Promise<{ ok: boolean; transactions: number; error?: string }> {
  return apiJson(`/api/integrations/events/${eventId}/reprocess`, { method: 'POST', body: '{}' });
}

// ----------------------------------------------------------------------------
// Importação de histórico por API (a chave fica cifrada no servidor e nunca volta)
// ----------------------------------------------------------------------------
export async function startHistoryImport(
  connectionId: string,
  input: { period_start: string; period_end: string; account_id: string; kind?: HistoryImportKind }
): Promise<HistoryImportRun> {
  const res = await apiJson<{ run: HistoryImportRun }>(`/api/integrations/connections/${connectionId}/history/start`, {
    method: 'POST',
    body: JSON.stringify({ period_start: input.period_start, period_end: input.period_end, account_id: input.account_id, kind: input.kind ?? 'payments' }),
  });
  return res.run;
}

/** Processa um lote (uma página) e devolve o progresso; numa execução "failed" funciona como "Retomar". */
export async function stepHistoryImport(runId: string): Promise<HistoryImportRun> {
  const res = await apiJson<{ run: HistoryImportRun; done: boolean }>(`/api/integrations/history/${runId}/step`, {
    method: 'POST',
    body: '{}',
  });
  return res.run;
}

export async function cancelHistoryImport(runId: string): Promise<HistoryImportRun> {
  const res = await apiJson<{ run: HistoryImportRun }>(`/api/integrations/history/${runId}/cancel`, { method: 'POST', body: '{}' });
  return res.run;
}

/** Execução mais recente da conexão (ou null), para oferecer "Retomar". */
export async function fetchLatestHistoryImport(connectionId: string, kind: HistoryImportKind): Promise<HistoryImportRun | null> {
  const res = await apiJson<{ run: HistoryImportRun | null }>(`/api/integrations/connections/${connectionId}/history/latest?kind=${kind}`);
  return res.run;
}

/** Confere a conexão no servidor sem gravar lançamento nem evento. */
export async function testConnection(connectionId: string): Promise<{ entries: number; paused: boolean }> {
  return apiJson(`/api/integrations/connections/${connectionId}/test`, { method: 'POST', body: '{}' });
}

// ============================================================================
// Conciliação bancária (RLS direto — o extrato é processado no navegador)
// ============================================================================
export async function sha256OfBytes(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function fetchStatementImports(): Promise<BankStatementImport[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('bank_statement_imports').select('*').order('created_at', { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []) as BankStatementImport[];
}

/** Todas as linhas já guardadas de uma conta, de todas as importações (a fila de revisão sai daqui). */
export async function fetchAccountLines(accountId: string): Promise<ReconciliationItem[]> {
  const sb = requireSupabase();
  const { data, error } = await fetchAllRows<Record<string, unknown>, { message: string }>((from, to) =>
    sb.from('reconciliation_items').select('*').eq('account_id', accountId).order('line_date').order('id').range(from, to)
  );
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    ...(r as unknown as ReconciliationItem),
    amount: num(r.amount),
    match_score: num(r.match_score),
    amount_diff: r.amount_diff === null || r.amount_diff === undefined ? null : num(r.amount_diff),
    match_reasons: Array.isArray(r.match_reasons) ? (r.match_reasons as string[]) : [],
  }));
}

/** Lançamentos já cobertos por alguma linha do extrato desta conta (não casam de novo). */
export async function fetchLinkedTransactionIds(accountId: string): Promise<Set<string>> {
  const sb = requireSupabase();
  const { data, error } = await fetchAllRows((from, to) =>
    sb.from('statement_line_links').select('transaction_id').eq('account_id', accountId).order('id').range(from, to)
  );
  if (error) throw new Error(error.message);
  return new Set(((data ?? []) as Array<{ transaction_id: string }>).map((r) => r.transaction_id));
}

export async function importStatement(params: {
  tenantId: string;
  account: FinancialAccount;
  fileName: string;
  fileSha256: string;
  statement: ParsedStatement;
  transactions: readonly Transaction[];
  accounts: readonly FinancialAccount[];
  categories: readonly Category[];
}): Promise<{ total: number; skippedDuplicates: number; beforeStart: number; byRule: number; ruleFailures: number; rulesSkipped: boolean }> {
  const sb = requireSupabase();
  const { account, statement } = params;
  const [stored, linked] = await Promise.all([fetchAccountLines(account.id), fetchLinkedTransactionIds(account.id)]);
  const { kept, ignored } = splitByStartDate(statement.lines, account.opening_balance_date);
  const { fresh, skipped } = selectNewLines(kept, stored);
  const lines = fresh.map((l, index) => ({ ...l, index }));
  const matches = matchStatementLines(lines, params.transactions, account.id, { alreadyReconciledIds: linked });
  const counts = summarizeMatches(matches);

  const { data: imp, error: impErr } = await sb
    .from('bank_statement_imports')
    .insert({
      tenant_id: params.tenantId,
      company_id: account.company_id,
      account_id: account.id,
      file_name: params.fileName.slice(0, 255),
      file_format: statement.format,
      file_sha256: params.fileSha256,
      period_start: statement.periodStart,
      period_end: statement.periodEnd,
      total_lines: lines.length,
      exact_count: counts.exact,
      partial_count: counts.partial,
      unmatched_count: counts.unmatched,
      status: lines.length === 0 ? 'completed' : 'reconciling',
      source_balance: statement.sourceBalance?.amount ?? null,
      source_balance_date: statement.sourceBalance?.date ?? null,
    })
    .select('id')
    .single();
  if (impErr) {
    if (impErr.code === '23505') throw new Error('Este arquivo de extrato já foi importado para esta conta.');
    throw new Error(impErr.message);
  }
  const importId = (imp as { id: string }).id;

  const rows = lines.map((l, i) => {
    const m = matches[i];
    return {
      tenant_id: params.tenantId,
      import_id: importId,
      account_id: account.id,
      line_index: l.index,
      line_date: l.date,
      amount: l.amount,
      description: l.description,
      fit_id: l.fitId,
      line_key: l.lineKey,
      operation_type: suggestOperationType(l.description, l.amount),
      match_status: m?.status ?? 'unmatched',
      matched_transaction_id: m?.transactionId ?? null,
      match_score: m?.score ?? 0,
      date_diff_days: m?.dateDiffDays ?? null,
      amount_diff: m?.amountDiff ?? null,
      match_reasons: m?.reasons ?? [],
    };
  });
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('reconciliation_items').insert(rows.slice(i, i + 500));
    if (error) {
      await sb.from('bank_statement_imports').delete().eq('id', importId);
      throw new Error(error.message);
    }
  }
  // A importação já está gravada: erro nas regras não pode parecer falha de importação
  const applied = await applyRules({ ...params, importId, lines, linked })
    .then((r) => ({ ...r, rulesSkipped: false }))
    .catch(() => ({ byRule: 0, ruleFailures: 0, rulesSkipped: true }));
  return { total: lines.length, skippedDuplicates: skipped, beforeStart: ignored, ...applied };
}

/** Aplica as regras do titular às linhas novas. Falha numa linha a deixa na fila, sem desfazer a importação. */
async function applyRules(params: {
  account: FinancialAccount;
  accounts: readonly FinancialAccount[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  importId: string;
  lines: readonly StatementLine[];
  linked: ReadonlySet<string>;
}): Promise<{ byRule: number; ruleFailures: number }> {
  const out = { byRule: 0, ruleFailures: 0 };
  const planned = planLineRules({ ...params, rules: await fetchStatementRules() });
  if (planned.length === 0) return out;

  const sb = requireSupabase();
  const { data, error } = await fetchAllRows<{ id: string; line_index: number }, { message: string }>((from, to) =>
    sb.from('reconciliation_items').select('id, line_index').eq('import_id', params.importId).order('line_index').range(from, to)
  );
  if (error) throw new Error(error.message);
  const ids = new Map((data ?? []).map((r) => [r.line_index, r.id]));

  for (const { index, actions } of planned) {
    const id = ids.get(index);
    if (!id) continue;
    try {
      if (!actions) throw new Error('regra inaplicável');
      await resolveStatementLine(id, actions);
      out.byRule += 1;
    } catch {
      out.ruleFailures += 1;
    }
  }
  return out;
}

/** Spec 009: ao terminar a importação por API, as regras do titular valem para as linhas que sobraram. */
export async function applyStatementRules(params: {
  importId: string;
  account: FinancialAccount;
  accounts: readonly FinancialAccount[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
}): Promise<{ byRule: number; ruleFailures: number }> {
  const [stored, linked] = await Promise.all([fetchAccountLines(params.account.id), fetchLinkedTransactionIds(params.account.id)]);
  return applyRules({ ...params, lines: ruleCandidates(stored, params.importId), linked });
}

// ----------------------------------------------------------------------------
// Desfazer importação (spec 010): o que a tela mostra antes e a função do banco que apaga
// ----------------------------------------------------------------------------
const chunks = <T,>(list: readonly T[], size = 100): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Lê direto do banco (inclui o outro lado de movimentos entre empresa e Pessoal). */
export async function fetchImportUndoData(
  importId: string
): Promise<{ itemIds: Set<string>; recordedIds: Set<string>; links: UndoLink[]; transactions: UndoTransaction[] }> {
  const sb = requireSupabase();
  const own = await sb.from('bank_statement_imports').select('created_transaction_ids').eq('id', importId).single();
  if (own.error) throw new Error(own.error.message);
  const recordedIds = new Set((own.data as { created_transaction_ids: string[] | null }).created_transaction_ids ?? []);
  const items = await fetchAllRows<{ id: string }, { message: string }>((from, to) =>
    sb.from('reconciliation_items').select('id').eq('import_id', importId).order('id').range(from, to)
  );
  if (items.error) throw new Error(items.error.message);
  const itemIds = new Set((items.data ?? []).map((r) => r.id));

  const linksBy = async (column: 'item_id' | 'transaction_id', values: string[]): Promise<UndoLink[]> => {
    const out: UndoLink[] = [];
    for (const part of chunks(values)) {
      const { data, error } = await sb.from('statement_line_links').select('item_id, transaction_id, origin').in(column, part);
      if (error) throw new Error(error.message);
      out.push(...((data ?? []) as UndoLink[]));
    }
    return out;
  };
  const transactionsBy = async (column: 'id' | 'cross_movement_id', values: string[]) => {
    const out: Array<Record<string, unknown>> = [];
    for (const part of chunks(values)) {
      const { data, error } = await sb
        .from('transactions')
        .select('id, cross_movement_id, description, amount, payment_date, due_date')
        .in(column, part);
      if (error) throw new Error(error.message);
      out.push(...((data ?? []) as Array<Record<string, unknown>>));
    }
    return out;
  };

  const mine = await linksBy('item_id', [...itemIds]);
  const linked = await transactionsBy('id', [...new Set([...mine.map((l) => l.transaction_id), ...recordedIds])]);
  const groups = [...new Set(linked.flatMap((t) => (t.cross_movement_id ? [String(t.cross_movement_id)] : [])))];
  const rows = new Map([...linked, ...(await transactionsBy('cross_movement_id', groups))].map((t) => [String(t.id), t]));
  const transactions = [...rows.values()].map((t) => ({
    id: String(t.id),
    cross_movement_id: t.cross_movement_id ? String(t.cross_movement_id) : null,
    description: String(t.description ?? ''),
    amount: num(t.amount),
    date: String(t.payment_date ?? t.due_date ?? ''),
  }));
  return { itemIds, recordedIds, links: await linksBy('transaction_id', [...rows.keys()]), transactions };
}

export async function undoStatementImport(importId: string, deleteCreated: boolean): Promise<{ deleted: number; kept: number }> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('undo_statement_import', { p_import_id: importId, p_delete_created: deleteCreated });
  if (error) throw new Error(error.message);
  return data as { deleted: number; kept: number };
}

/** Linhas vindas de arquivo (PDF, OFX, CSV) na conta e no período: seriam repetidas pelo extrato do banco (spec 010). */
export async function fetchFileImportsInPeriod(
  accountId: string,
  start: string,
  end: string
): Promise<Array<{ import: BankStatementImport; lines: number }>> {
  const sb = requireSupabase();
  const found = await fetchAllRows<{ import_id: string }, { message: string }>((from, to) =>
    sb.from('reconciliation_items').select('import_id').eq('account_id', accountId).gte('line_date', start).lte('line_date', end).order('id').range(from, to)
  );
  if (found.error) throw new Error(found.error.message);
  const counts = new Map<string, number>();
  for (const row of found.data ?? []) counts.set(row.import_id, (counts.get(row.import_id) ?? 0) + 1);
  if (counts.size === 0) return [];
  const out: Array<{ import: BankStatementImport; lines: number }> = [];
  for (const part of chunks([...counts.keys()])) {
    const { data, error } = await sb.from('bank_statement_imports').select('*').in('id', part).neq('file_format', 'api');
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as BankStatementImport[]).map((i) => ({ import: i, lines: counts.get(i.id) ?? 0 })));
  }
  return out;
}

export async function fetchImportLines(importId: string): Promise<Array<{ line_date: string; amount: number }>> {
  const sb = requireSupabase();
  const { data, error } = await fetchAllRows<{ line_date: string; amount: unknown }, { message: string }>((from, to) =>
    sb.from('reconciliation_items').select('line_date, amount').eq('import_id', importId).order('id').range(from, to)
  );
  if (error) throw new Error(error.message);
  return (data ?? []).map((l) => ({ line_date: l.line_date, amount: num(l.amount) }));
}

export async function fetchStatementRules(): Promise<StatementRule[]> {
  const sb = requireSupabase();
  const { data, error } = await fetchAllRows<StatementRule, { message: string }>((from, to) =>
    sb.from('statement_rules').select('*').order('created_at').order('id').range(from, to)
  );
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Cria a regra; a mesma conta, sentido e texto atualiza a que já existe. */
export async function saveStatementRule(tenantId: string, rule: NewStatementRule): Promise<void> {
  const sb = requireSupabase();
  const matchText = normalizeStatementText(rule.match_text).slice(0, 200);
  if (matchText.length < 3) throw new Error('O texto da regra precisa de ao menos 3 caracteres.');
  // Lista fechada: o banco concede escrita só a estas colunas (migration 0010)
  const columns = {
    account_id: rule.account_id,
    direction: rule.direction,
    match_text: matchText,
    operation_type: rule.operation_type,
    category_id: rule.category_id,
    other_account_id: rule.other_account_id,
    is_active: true,
  };
  const { error } = await sb.from('statement_rules').insert({ tenant_id: tenantId, ...columns });
  if (!error) return;
  if (error.code !== '23505') throw new Error(error.message);
  let query = sb.from('statement_rules').update(columns).eq('direction', columns.direction).eq('match_text', matchText);
  query = columns.account_id ? query.eq('account_id', columns.account_id) : query.is('account_id', null);
  const { error: updateError } = await query;
  if (updateError) throw new Error(updateError.message);
}

export async function setStatementRuleActive(id: string, isActive: boolean): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('statement_rules').update({ is_active: isActive }).eq('id', id);
  if (error) throw new Error(error.message);
}

export interface ChargeIncome {
  description: string;
  counterparty_name: string | null;
  product_service_id: string | null;
  project_id: string | null;
}

/**
 * Specs 009 e 011: receitas que ainda não têm estorno lançado, pela chave do pagamento no provedor.
 * Usado para deixar o estorno do extrato pronto para confirmar. A chave do resultado é `origem:pagamento`.
 */
export async function fetchRefundableCharges(
  payments: ReadonlyArray<{ source: PaymentSource; ref: string }>
): Promise<Map<string, ChargeIncome>> {
  const out = new Map<string, ChargeIncome>();
  if (payments.length === 0) return out;
  const sb = requireSupabase();
  const refunded = new Set<string>();
  for (const source of new Set(payments.map((p) => p.source))) {
    const refs = [...new Set(payments.filter((p) => p.source === source).map((p) => p.ref))];
    for (let i = 0; i < refs.length; i += 100) {
      const { data, error } = await sb
        .from('transactions')
        .select('external_ref, external_role, description, counterparty_name, product_service_id, project_id')
        .eq('external_source', source)
        .in('external_ref', refs.slice(i, i + 100))
        .in('external_role', ['income', 'refund']);
      if (error) throw new Error(error.message);
      for (const row of (data ?? []) as Array<ChargeIncome & { external_ref: string; external_role: string }>) {
        if (row.external_role === 'refund') refunded.add(`${source}:${row.external_ref}`);
        else out.set(`${source}:${row.external_ref}`, row);
      }
    }
  }
  refunded.forEach((key) => out.delete(key));
  return out;
}

/** Grava a decisão sobre uma linha: lançamentos, ligações e resolução numa só transação (0010). */
export async function resolveStatementLine(itemId: string, actions: StatementActions): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc('resolve_statement_line', { p_item_id: itemId, p_actions: actions });
  if (error) {
    if (error.message.includes('uq_statement_line_links_tx')) {
      throw new Error('Este lançamento já está ligado a outra linha do extrato desta conta.');
    }
    throw new Error(error.message);
  }
}

// ============================================================================
// Comprovantes por foto (OCR)
// ============================================================================
export async function uploadReceiptFile(tenantId: string, file: Blob, fileName: string): Promise<string> {
  const sb = requireSupabase();
  const ext = (fileName.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'jpg';
  const path = `${tenantId}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from('receipts').upload(path, file, {
    contentType: file.type || 'image/jpeg',
    upsert: false,
  });
  if (error) throw new Error(`Falha ao guardar o comprovante: ${error.message}`);
  return path;
}

export async function getReceiptSignedUrl(path: string): Promise<string | null> {
  const sb = requireSupabase();
  const { data } = await sb.storage.from('receipts').createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
}

export async function classifyReceiptText(input: {
  company_id: string;
  sanitized_text: string;
  amount: number | null;
  date: string | null;
}): Promise<OcrClassification> {
  return apiJson('/api/ocr/classify', { method: 'POST', body: JSON.stringify(input) });
}

export async function createReceiptDraft(row: Omit<ReceiptDraft, 'id' | 'created_at' | 'status' | 'transaction_id'>): Promise<ReceiptDraft> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('receipt_drafts').insert({ ...row, status: 'pending_review' }).select().single();
  if (error) throw new Error(error.message);
  return data as ReceiptDraft;
}

export async function fetchPendingReceiptDrafts(): Promise<ReceiptDraft[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('receipt_drafts')
    .select('*')
    .eq('status', 'pending_review')
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) throw new Error(error.message);
  return (data ?? []) as ReceiptDraft[];
}

export async function confirmReceiptDraft(params: {
  tenantId: string;
  userEmail: string;
  draftId: string;
  companyId: string;
  accountId: string;
  transactionType: 'income' | 'expense';
  description: string;
  amount: number;
  date: string;
  paid: boolean;
  categoryId: string | null;
  productServiceId: string | null;
  projectId: string | null;
  installments: number;
}): Promise<Transaction[]> {
  const sb = requireSupabase();
  const created = await createTransactionsBatch(params.tenantId, params.userEmail, {
    company_id: params.companyId,
    account_id: params.accountId,
    destination_account_id: null,
    category_id: params.categoryId,
    product_service_id: params.productServiceId,
    project_id: params.projectId,
    transaction_type: params.transactionType,
    status: params.paid ? 'paid' : 'pending',
    description: params.description,
    amount: params.amount,
    competence_date: params.date,
    due_date: params.date,
    payment_date: params.paid ? params.date : null,
    schedule_mode: params.installments > 1 ? 'installments' : 'single',
    total_occurrences: params.installments > 1 ? params.installments : undefined,
    notes: `comprovante:${params.draftId}`,
  });
  const { error } = await sb
    .from('receipt_drafts')
    .update({ status: 'confirmed', transaction_id: created[0]?.id ?? null, company_id: params.companyId })
    .eq('id', params.draftId);
  if (error) throw new Error(error.message);
  return created;
}

export async function discardReceiptDraft(draftId: string, storagePath: string | null): Promise<void> {
  const sb = requireSupabase();
  if (storagePath) await sb.storage.from('receipts').remove([storagePath]);
  const { error } = await sb.from('receipt_drafts').update({ status: 'discarded', storage_path: null }).eq('id', draftId);
  if (error) throw new Error(error.message);
}

// ============================================================================
// Alertas, agenda e backup
// ============================================================================
export const DEFAULT_EDITABLE_PREFERENCES: EditablePreferences = {
  email_enabled: false,
  email_to: null,
  whatsapp_enabled: false,
  whatsapp_number: null,
  notify_due_today: true,
  notify_overdue: true,
  notify_weekly_summary: true,
  weekly_summary_weekday: 1,
  notify_cfo_critical: true,
  include_real_labels: false,
  calendar_sync_enabled: false,
  calendar_id: 'primary',
  calendar_days_ahead: 60,
  backup_enabled: false,
  backup_retention_count: 30,
};

export async function fetchPreferences(): Promise<NotificationPreferencesRow | null> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('notification_preferences').select('*').maybeSingle();
  if (error) throw new Error(error.message);
  return (data as NotificationPreferencesRow | null) ?? null;
}

export async function savePreferences(tenantId: string, prefs: EditablePreferences, exists: boolean): Promise<void> {
  const sb = requireSupabase();
  // Lista fechada: o banco só concede escrita a estas colunas (GRANT por coluna na migration 0006).
  // `select('*')` também traz created_at/updated_at/etc.; enviá-los causaria "permission denied".
  const clean: EditablePreferences = {
    email_enabled: prefs.email_enabled,
    email_to: prefs.email_to?.trim() || null,
    whatsapp_enabled: prefs.whatsapp_enabled,
    whatsapp_number: prefs.whatsapp_number?.replace(/\D/g, '') || null,
    notify_due_today: prefs.notify_due_today,
    notify_overdue: prefs.notify_overdue,
    notify_weekly_summary: prefs.notify_weekly_summary,
    weekly_summary_weekday: prefs.weekly_summary_weekday,
    notify_cfo_critical: prefs.notify_cfo_critical,
    include_real_labels: prefs.include_real_labels,
    calendar_sync_enabled: prefs.calendar_sync_enabled,
    calendar_id: prefs.calendar_id?.trim() || 'primary',
    calendar_days_ahead: prefs.calendar_days_ahead,
    backup_enabled: prefs.backup_enabled,
    backup_retention_count: prefs.backup_retention_count,
  };
  if (clean.email_enabled && !clean.email_to) throw new Error('Informe o e-mail que receberá os alertas.');
  if (clean.whatsapp_enabled && !clean.whatsapp_number) throw new Error('Informe o número de WhatsApp com DDI e DDD (ex.: 5511999998888).');
  if (exists) {
    const { error } = await sb.from('notification_preferences').update(clean).eq('tenant_id', tenantId);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await sb.from('notification_preferences').insert({ tenant_id: tenantId, ...clean });
    if (error) throw new Error(error.message);
  }
}

export async function fetchBackupLogs(): Promise<BackupLogRow[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('backup_logs').select('*').order('started_at', { ascending: false }).limit(30);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    ...(r as unknown as BackupLogRow),
    size_bytes: r.size_bytes === null ? null : num(r.size_bytes),
  }));
}

export async function fetchNotificationLogs(): Promise<NotificationLogRow[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('notification_logs').select('*').order('created_at', { ascending: false }).limit(30);
  if (error) throw new Error(error.message);
  return (data ?? []) as NotificationLogRow[];
}

export async function fetchAutomationStatus(): Promise<AutomationStatus> {
  return apiJson('/api/automation/status');
}

export async function startGoogleConnect(): Promise<void> {
  const { url } = await apiJson<{ url: string }>('/api/google/oauth/start');
  window.location.assign(url);
}

export async function disconnectGoogleAccount(): Promise<void> {
  await apiJson('/api/google/disconnect', { method: 'POST', body: '{}' });
}

export async function runCalendarSyncNow(): Promise<{ created: number; updated: number; deleted: number; unchanged: number; errors: string[] }> {
  return apiJson('/api/calendar/sync', { method: 'POST', body: '{}' });
}

export async function sendTestAlert(): Promise<{ results: Array<{ channel: string; status: string; error?: string }> }> {
  return apiJson('/api/alerts/test', { method: 'POST', body: '{}' });
}

export async function runDailyJobsNow(): Promise<Record<string, unknown>> {
  return apiJson('/api/automation/run-daily', { method: 'POST', body: '{}' });
}

/** Executa o backup. Sem Google conectado, o servidor devolve o arquivo cifrado para download. */
export async function runBackupNow(): Promise<{ mode: 'drive'; summary: Record<string, unknown> } | { mode: 'download'; fileName: string; sha256: string }> {
  const res = await apiFetch('/api/backup/run', { method: 'POST', body: '{}' });
  const type = res.headers.get('Content-Type') ?? '';
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Falha no backup (${res.status}).`);
  }
  if (type.includes('application/octet-stream')) {
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'vertice-backup.vtxbak';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return { mode: 'download', fileName, sha256: res.headers.get('X-Backup-Sha256') ?? '' };
  }
  return { mode: 'drive', summary: (await res.json()) as Record<string, unknown> };
}

export async function verifyLatestBackup(): Promise<{
  fileName: string | null;
  sha256Matches: boolean;
  decrypted: boolean;
  rowsInFile: number;
  rowsExpected: number | null;
  tables: Array<{ table: string; count: number }>;
  createdAt: string | null;
}> {
  return apiJson('/api/backup/verify', { method: 'POST', body: '{}' });
}
