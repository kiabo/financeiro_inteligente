import type {
  NewStatementLine,
  StatementLineRecord,
  StatementResolution,
  StatementStore,
} from '../../integrations/history/statementRunner.ts';
import { StoreConflictError } from '../../integrations/history/paymentUpsert.ts';
import { MemoryTransactionStore } from './memoryStore.ts';

export type MemoryLine = NewStatementLine & StatementLineRecord & { tenant_id: string };

export interface MemoryImport {
  id: string;
  file_sha256: string;
  account_id: string;
  total_lines: number;
  status: string;
  source_balance?: number;
  source_balance_date?: string;
  source_opening_balance?: number;
  created_transaction_ids?: string[];
}

/**
 * Extrato em memória. `resolve` imita `resolve_statement_line` (0012): liga, dá baixa, ajusta o valor e cria,
 * com a chave externa única e um lançamento coberto uma só vez.
 */
export class MemoryStatementStore implements StatementStore {
  lines: MemoryLine[] = [];
  imports: MemoryImport[] = [];
  links: Array<{ line_id: string; transaction_id: string }> = [];
  accounts = new Map<string, { id: string; company_id: string; opening_balance_date: string | null }>();
  categories = new Map<string, string>(); // "empresa:código" → id
  private seq = 0;

  constructor(readonly tx: MemoryTransactionStore) {}

  private row = (id: string) => this.tx.rows.find((r) => r.id === id) as (MemoryTransactionStore['rows'][number] & Record<string, unknown>) | undefined;

  async getAccount(_tenantId: string, accountId: string) {
    return this.accounts.get(accountId) ?? null;
  }

  async createImport(_tenantId: string, input: { account_id: string; file_sha256: string }) {
    const found = this.imports.find((i) => i.file_sha256 === input.file_sha256 && i.account_id === input.account_id);
    if (found) return found.id;
    const created = { id: `imp-${++this.seq}`, file_sha256: input.file_sha256, account_id: input.account_id, total_lines: 0, status: 'reconciling' };
    this.imports.push(created);
    return created.id;
  }

  async updateImport(_tenantId: string, importId: string, patch: Partial<MemoryImport>) {
    Object.assign(this.imports.find((i) => i.id === importId)!, patch);
  }

  async recordCreated(_tenantId: string, importId: string, ids: string[]) {
    const found = this.imports.find((i) => i.id === importId)!;
    found.created_transaction_ids = [...new Set([...(found.created_transaction_ids ?? []), ...ids])];
  }

  /** O que "Desfazer importação" faz com a opção de apagar: os anotados, as linhas, as ligações e o extrato. */
  undo(importId: string) {
    const lineIds = new Set(this.lines.filter((l) => l.import_id === importId).map((l) => l.id));
    const gone = new Set([
      ...(this.imports.find((i) => i.id === importId)!.created_transaction_ids ?? []),
      // criados por `resolve`
      ...this.links.filter((l) => lineIds.has(l.line_id) && l.transaction_id.startsWith('man-')).map((l) => l.transaction_id),
    ]);
    this.tx.rows.splice(0, this.tx.rows.length, ...this.tx.rows.filter((r) => !gone.has(r.id)));
    this.links = this.links.filter((l) => !lineIds.has(l.line_id));
    this.lines = this.lines.filter((l) => !lineIds.has(l.id));
    this.imports = this.imports.filter((i) => i.id !== importId);
  }

  async importStats(tenantId: string, importId: string) {
    const mine = this.lines.filter((l) => l.tenant_id === tenantId && l.import_id === importId);
    return {
      lines: mine.length,
      resolved: mine.filter((l) => l.resolution !== 'pending').length,
      nextIndex: mine.reduce((max, l) => Math.max(max, l.line_index + 1), 0),
    };
  }

  async findLines(tenantId: string, accountId: string, lineKeys: string[]) {
    return this.lines
      .filter((l) => l.tenant_id === tenantId && l.account_id === accountId && lineKeys.includes(l.line_key))
      .map((l) => ({ ...l }));
  }

  async insertLine(tenantId: string, line: NewStatementLine) {
    if (this.lines.some((l) => l.import_id === line.import_id && l.line_index === line.line_index)) throw new Error('line_index repetido');
    if (this.lines.some((l) => l.account_id === line.account_id && l.line_key === line.line_key)) throw new Error('line_key repetida');
    const created: MemoryLine = { ...line, tenant_id: tenantId, id: `line-${++this.seq}`, resolution: 'pending' };
    this.lines.push(created);
    return { ...created };
  }

  async insertLines(tenantId: string, lines: NewStatementLine[]) {
    for (const line of lines) await this.insertLine(tenantId, line);
  }

  async findCategory(_tenantId: string, companyId: string, code: string) {
    return this.categories.get(`${companyId}:${code}`) ?? null;
  }

  async ensureAnticipationCategory(_tenantId: string, companyId: string) {
    this.categories.set(`${companyId}:7.5`, `cat-${companyId}-7.5`);
    return `cat-${companyId}-7.5`;
  }

  async isLinked(_tenantId: string, transactionId: string) {
    return this.links.some((l) => l.transaction_id === transactionId);
  }

  async hasManualEntry(_tenantId: string, q: { accountId: string; type: string; amount: number; date: string; toleranceDays: number }) {
    const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
    return this.tx.rows.some((r) => {
      const row = r as typeof r & { transaction_type?: string };
      return (
        row.external_source === null && row.account_id === q.accountId && row.transaction_type === q.type &&
        row.status !== 'canceled' && Math.abs(row.amount - q.amount) < 0.01 &&
        Math.abs(day(row.payment_date ?? row.due_date) - day(q.date)) <= q.toleranceDays &&
        !this.links.some((l) => l.transaction_id === row.id)
      );
    });
  }

  async moveToAccount(_tenantId: string, transactionId: string, accountId: string) {
    this.row(transactionId)!.account_id = accountId;
  }

  /** Falha injetável para uma linha (ex.: erro do banco). */
  failResolveFor: string | null = null;

  async resolve(tenantId: string, lineId: string, actions: StatementResolution) {
    const line = this.lines.find((l) => l.id === lineId && l.tenant_id === tenantId)!;
    if (line.resolution !== 'pending') throw new Error('Esta linha do extrato já foi resolvida.');
    if (this.failResolveFor === line.line_key) throw new Error('falha do banco');
    // Tudo ou nada: confere antes de gravar
    for (const l of actions.link) {
      const row = this.row(l.transaction_id);
      if (!row || row.account_id !== line.account_id) throw new Error('Lançamento não pertence à conta deste extrato.');
      if (this.links.some((x) => x.transaction_id === l.transaction_id)) throw new Error('lançamento já ligado');
    }
    for (const c of actions.create) {
      if (c.external_ref && this.tx.rows.some((r) => r.external_ref === c.external_ref && r.external_role === c.external_role)) {
        throw new StoreConflictError();
      }
    }
    for (const l of actions.link) {
      const row = this.row(l.transaction_id)!;
      if (l.settle) Object.assign(row, { status: 'paid', payment_date: line.line_date });
      if (l.amount !== undefined) row.amount = l.amount;
      this.links.push({ line_id: lineId, transaction_id: l.transaction_id });
    }
    for (const c of actions.create) {
      const id = `man-${++this.seq}`;
      this.tx.rows.push({
        ...c,
        id,
        tenant_id: tenantId,
        role: c.external_role ?? 'fee',
        notes: null,
        external_source: c.external_source ?? null,
        external_ref: c.external_ref ?? null,
        external_role: c.external_role ?? null,
      } as unknown as MemoryTransactionStore['rows'][number]);
      this.links.push({ line_id: lineId, transaction_id: id });
    }
    line.resolution = actions.create.length > 0 ? 'created' : 'confirmed';
  }
}
