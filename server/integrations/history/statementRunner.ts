import type { Category, ProductService } from '../../../src/modules/core/types.ts';
import { buildMonthlyWindows, validateHistoryPeriod, type HistoryWindow } from '../../../src/modules/integrations/historyPeriod.ts';
import type { OperationType } from '../../../src/modules/integrations/operationTypes.ts';
import { roundMoney, toISODateBR } from '../webhooks/utils.ts';
import { planTransactionsForEvent, type IntegrationConnectionRow } from '../webhooks/webhookCore.ts';
import { mapAsaasStatementLine, type MappedStatementLine } from './asaasStatementMapper.ts';
import {
  HistoryRunError,
  finishRun,
  resumeRun,
  runningMessage,
  toPublicRun,
  type HistoryDeps,
  type PublicRun,
  type RunRecord,
} from './historyRunner.ts';
import { mapAsaasPayment } from './mappers.ts';
import { upsertPayment, type ExternalRole, type StoredPaymentRow } from './paymentUpsert.ts';
import { ProviderAuthError, ProviderError, type AsaasStatementEntry } from './providerClients.ts';

/**
 * Importação do extrato do Asaas (spec 009).
 *
 * Cada passo processa uma página: grava as linhas na camada de extrato (spec 008) e resolve o que é certo,
 * sempre pela função `resolve_statement_line`. As cobranças têm uma fonte só (`upsertPayment`, a mesma chave
 * do webhook e da importação de histórico), então nada duplica, em qualquer ordem.
 */

const MAX_RUN_ERRORS = 50;
/** Dias de folga para reconhecer um lançamento digitado à mão (mesma da conciliação) */
const MANUAL_TOLERANCE_DAYS = 3;

export interface StatementSource {
  listStatement(params: { start: string; end: string; offset: number; limit?: number }): Promise<{ items: AsaasStatementEntry[]; hasMore: boolean }>;
  getPayment(id: string): Promise<Record<string, unknown>>;
  getCustomerName(id: string): Promise<string | null>;
}

export interface StatementAccount {
  id: string;
  company_id: string;
  opening_balance_date: string | null;
}

export interface StatementLineRecord {
  id: string;
  line_key: string;
  import_id: string;
  resolution: 'pending' | 'confirmed' | 'created' | 'ignored';
}

export interface NewStatementLine {
  import_id: string;
  account_id: string;
  line_index: number;
  line_date: string;
  amount: number;
  description: string;
  line_key: string;
  operation_type: OperationType;
  counterparty_name: string | null;
  source_type: string;
  payment_ref: string | null;
}

/** Item de `create` de `resolve_statement_line` (migrations 0011 e 0012). */
export interface StatementCreateRow {
  company_id: string;
  account_id: string;
  category_id: string;
  transaction_type: 'income' | 'expense';
  status: 'paid';
  description: string;
  amount: number;
  competence_date: string;
  due_date: string;
  payment_date: string;
  external_source?: string;
  external_ref?: string;
  external_role?: ExternalRole;
}

export interface StatementResolution {
  resolution: 'apply';
  operation_type: OperationType;
  create: StatementCreateRow[];
  link: Array<{ transaction_id: string; settle: boolean; amount?: number }>;
}

export interface StatementStore {
  getAccount(tenantId: string, accountId: string): Promise<StatementAccount | null>;
  /** Uma importação por execução: repetida (mesmo hash), devolve a existente */
  createImport(
    tenantId: string,
    input: { company_id: string; account_id: string; file_name: string; file_sha256: string; period_start: string; period_end: string }
  ): Promise<string>;
  updateImport(
    tenantId: string,
    importId: string,
    patch: {
      total_lines: number;
      status: 'reconciling' | 'completed';
      source_balance?: number;
      source_balance_date?: string;
      source_opening_balance?: number;
    }
  ): Promise<void>;
  /** Spec 015: o que a importação criou fora de `resolve`; o "Desfazer importação" pode apagar */
  recordCreated(tenantId: string, importId: string, transactionIds: string[]): Promise<void>;
  findLines(tenantId: string, accountId: string, lineKeys: string[]): Promise<StatementLineRecord[]>;
  insertLine(tenantId: string, line: NewStatementLine): Promise<StatementLineRecord>;
  findCategory(tenantId: string, companyId: string, code: string): Promise<string | null>;
  /** 7.5 "Antecipação de Recebíveis", criada na primeira antecipação da empresa */
  ensureAnticipationCategory(tenantId: string, companyId: string): Promise<string | null>;
  isLinked(tenantId: string, transactionId: string): Promise<boolean>;
  /** Lançamento sem chave externa, não ligado a extrato, com o mesmo valor e data próxima */
  hasManualEntry(
    tenantId: string,
    query: { accountId: string; type: 'income' | 'expense'; amount: number; date: string; toleranceDays: number }
  ): Promise<boolean>;
  moveToAccount(tenantId: string, transactionId: string, accountId: string): Promise<void>;
  resolve(tenantId: string, lineId: string, actions: StatementResolution): Promise<void>;
}

export interface StatementDeps extends Pick<HistoryDeps, 'runs' | 'txStore' | 'audit' | 'now'> {
  statements: StatementStore;
  createStatementSource(apiKey: string): StatementSource;
  loadCatalog(tenantId: string): Promise<{ categories: Category[]; products: ProductService[] }>;
  /** Hash do id da execução (identifica a importação dela) */
  hash(text: string): string;
}

const ACCESS_MESSAGE = 'O Asaas recusou a consulta do extrato. Confira se a chave é a de produção, se não foi revogada e se tem permissão para consultar o extrato.';

const formatBR = (iso: string) => iso.split('-').reverse().join('/');

const clamp = (text: string): string => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length >= 2 ? clean.slice(0, 240) : 'Lançamento do extrato';
};

const safeMessage = (err: unknown): string => (err instanceof Error ? err.message : 'Erro inesperado.').replace(/\s+/g, ' ').slice(0, 200);

const importFor = (deps: StatementDeps, run: RunRecord): Promise<string> =>
  deps.statements.createImport(run.tenant_id, {
    company_id: run.company_id,
    account_id: run.account_id,
    file_name: `Asaas ${formatBR(run.period_start)} a ${formatBR(run.period_end)}`,
    file_sha256: deps.hash(`asaas-run:${run.id}`),
    period_start: run.period_start,
    period_end: run.period_end,
  });

export async function startStatementRun(
  deps: StatementDeps,
  params: { tenantId: string; connection: IntegrationConnectionRow; apiKey: string | null; accountId: string; start: string; end: string }
): Promise<PublicRun> {
  const { tenantId, connection } = params;
  if (connection.provider !== 'asaas') throw new HistoryRunError('A importação de movimentações está disponível só para o Asaas.', 400);
  if (!params.apiKey) throw new HistoryRunError('Configure a chave de API desta conexão antes de importar as movimentações.', 400);
  if (!params.accountId) throw new HistoryRunError('Escolha a conta de destino da importação.', 400);

  const period = validateHistoryPeriod({ start: params.start, end: params.end, today: toISODateBR(undefined, deps.now()), provider: 'asaas' });
  if (!period.ok) throw new HistoryRunError(period.message, 400);

  const account = await deps.statements.getAccount(tenantId, params.accountId);
  if (!account || !connection.company_id || account.company_id !== connection.company_id) {
    throw new HistoryRunError('A conta de destino precisa ser uma conta da empresa desta conexão.', 400);
  }

  const active = await deps.runs.findRunning(tenantId, connection.id);
  if (active) {
    throw new HistoryRunError(runningMessage(active.kind), 409, toPublicRun(active));
  }

  // Testa a chave com a própria consulta do extrato
  try {
    await deps.createStatementSource(params.apiKey).listStatement({ start: period.start, end: period.end, offset: 0, limit: 1 });
  } catch (err) {
    if (err instanceof ProviderAuthError) throw new HistoryRunError(ACCESS_MESSAGE, 400);
    if (err instanceof ProviderError) throw new HistoryRunError(err.message, err.resumable ? 502 : 400);
    throw err;
  }

  let run = await deps.runs.create({
    tenant_id: tenantId,
    connection_id: connection.id,
    provider: 'asaas',
    company_id: connection.company_id,
    account_id: params.accountId,
    period_start: period.start,
    period_end: period.end,
    status: 'running',
    phase: 'payments',
    kind: 'statement',
    import_id: null,
    cursor: { window: 0, offset: 0, customersOffset: 0 },
    customers: {},
    count_created: 0,
    count_updated: 0,
    count_ignored: 0,
    count_marked_apart: 0,
    count_failed: 0,
    errors: [],
    last_error: null,
    started_at: deps.now().toISOString(),
    finished_at: null,
  });
  run = await deps.runs.update(tenantId, run.id, { import_id: await importFor(deps, run) });
  return toPublicRun(run);
}

/** O que um passo precisa para resolver linhas. */
interface Context {
  deps: StatementDeps;
  run: RunRecord;
  connection: IntegrationConnectionRow;
  source: StatementSource;
  account: StatementAccount;
  catalog: { categories: Category[]; products: ProductService[] };
  customers: Record<string, string>;
}

/** Contadores: criadas = linhas novas; atualizadas = resolvidas sozinhas; ignoradas = já importadas; à parte = fora (antes do início ou zeradas). */
export async function stepStatementRun(
  deps: StatementDeps,
  params: { tenantId: string; runId: string; connection: IntegrationConnectionRow; apiKey: string | null }
): Promise<PublicRun> {
  const { tenantId } = params;
  let run = await deps.runs.get(tenantId, params.runId);
  if (!run || run.connection_id !== params.connection.id || run.kind !== 'statement') throw new HistoryRunError('Importação não encontrada.', 404);
  if (run.status === 'completed' || run.status === 'canceled') return toPublicRun(run);
  if (!params.apiKey) throw new HistoryRunError('Configure a chave de API desta conexão para continuar.', 400);
  run = await resumeRun(deps, run);

  const windows = buildMonthlyWindows(run.period_start, run.period_end);
  const window: HistoryWindow | undefined = windows[run.cursor.window];
  if (!window) return toPublicRun(await finishRun(deps, run));

  const account = await deps.statements.getAccount(tenantId, run.account_id);
  if (!account) throw new HistoryRunError('A conta de destino desta importação não existe mais.', 409);
  if (!run.import_id) run = await deps.runs.update(tenantId, run.id, { import_id: await importFor(deps, run) });
  const importId = run.import_id!;

  const source = deps.createStatementSource(params.apiKey);
  try {
    const page = await source.listStatement({ start: window.start, end: window.end, offset: run.cursor.offset });
    const ctx: Context = {
      deps,
      run,
      connection: params.connection,
      source,
      account,
      catalog: await deps.loadCatalog(tenantId),
      customers: { ...run.customers },
    };
    const existing = new Map(
      (await deps.statements.findLines(tenantId, account.id, page.items.map((e) => `asaas:${e.id}`))).map((l) => [l.line_key, l])
    );

    const counts = { created: 0, updated: 0, ignored: 0, marked_apart: 0, failed: 0 };
    const errors = [...run.errors];
    const kept: AsaasStatementEntry[] = [];

    for (const [i, entry] of page.items.entries()) {
      // Antes da data de início o saldo inicial já resume tudo (spec 003)
      if (account.opening_balance_date && entry.date < account.opening_balance_date) {
        counts.marked_apart += 1;
        continue;
      }
      kept.push(entry);
      const amount = roundMoney(entry.value);
      if (amount === 0) {
        counts.marked_apart += 1;
        continue;
      }

      const lineKey = `asaas:${entry.id}`;
      let line = existing.get(lineKey);
      // Linha de outra importação nunca é mexida, mesmo que o titular a tenha reaberto
      if (line && line.import_id !== importId) {
        counts.ignored += 1;
        continue;
      }
      const mapped = mapAsaasStatementLine(entry);
      line ??= await deps.statements.insertLine(tenantId, {
        import_id: importId,
        account_id: account.id,
        // Posição estável (mês, deslocamento): a retomada não repete índice
        line_index: run.cursor.window * 1_000_000 + run.cursor.offset + i,
        line_date: entry.date,
        amount,
        description: entry.description,
        line_key: lineKey,
        operation_type: mapped.operationType,
        counterparty_name: mapped.counterparty,
        source_type: entry.type.slice(0, 80),
        payment_ref: entry.paymentId,
      });
      counts.created += 1;
      // Retomada de um passo que falhou depois de resolver a linha
      if (line.resolution !== 'pending') {
        counts.updated += 1;
        continue;
      }
      if (mapped.action === 'queue') continue;
      try {
        if (await autoResolve(ctx, entry, mapped, line.id)) counts.updated += 1;
      } catch (err) {
        if (err instanceof ProviderError && (err.resumable || err instanceof ProviderAuthError)) throw err;
        counts.failed += 1;
        // Só o id da movimentação: nem nomes, nem textos do extrato
        if (errors.length < MAX_RUN_ERRORS) errors.push({ ref: entry.id, message: safeMessage(err) });
      }
    }

    const total = run.count_created + counts.created;
    const resolved = run.count_updated + counts.updated;
    const withBalance = kept.filter((e) => e.balance !== null);
    const last = withBalance.at(-1);
    const first = withBalance[0];
    // Saldo na véspera da data de início, quando o período a alcança: saldo antes da primeira movimentação mantida
    const opening =
      !run.cursor.openingSet && account.opening_balance_date && run.period_start <= account.opening_balance_date && first
        ? roundMoney(first.balance! - first.value)
        : null;
    await deps.statements.updateImport(tenantId, importId, {
      total_lines: total,
      status: total > resolved ? 'reconciling' : 'completed',
      ...(last ? { source_balance: roundMoney(last.balance!), source_balance_date: last.date } : {}),
      ...(opening !== null ? { source_opening_balance: opening } : {}),
    });

    const exhausted = !page.hasMore || page.items.length === 0;
    const openingSet = run.cursor.openingSet || opening !== null;
    const cursor = {
      ...run.cursor,
      window: exhausted ? run.cursor.window + 1 : run.cursor.window,
      offset: exhausted ? 0 : run.cursor.offset + page.items.length,
      ...(openingSet ? { openingSet } : {}),
    };
    run = await deps.runs.update(tenantId, run.id, {
      cursor,
      customers: ctx.customers,
      count_created: total,
      count_updated: resolved,
      count_ignored: run.count_ignored + counts.ignored,
      count_marked_apart: run.count_marked_apart + counts.marked_apart,
      count_failed: run.count_failed + counts.failed,
      errors,
    });
    if (cursor.window >= windows.length) run = await finishRun(deps, run);
    return toPublicRun(run);
  } catch (err) {
    if (err instanceof ProviderError) {
      // Mantém o cursor e o que já entrou: "Retomar" continua daqui
      const message = err instanceof ProviderAuthError ? ACCESS_MESSAGE : err.message;
      run = await deps.runs.update(tenantId, run.id, { status: 'failed', last_error: message });
      return toPublicRun(run);
    }
    throw err;
  }
}

/** Resolve a linha quando há certeza; `false` a deixa na fila. */
async function autoResolve(ctx: Context, entry: AsaasStatementEntry, mapped: MappedStatementLine, lineId: string): Promise<boolean> {
  const { deps, run, account } = ctx;
  const tenantId = run.tenant_id;
  const amount = roundMoney(Math.abs(entry.value));
  const type = entry.value > 0 ? 'income' : 'expense';
  const resolve = async (actions: Pick<StatementResolution, 'create' | 'link'>) => {
    await deps.statements.resolve(tenantId, lineId, { resolution: 'apply', operation_type: mapped.operationType, ...actions });
    return true;
  };
  const manualEntry = () =>
    deps.statements.hasManualEntry(tenantId, { accountId: account.id, type, amount, date: entry.date, toleranceDays: MANUAL_TOLERANCE_DAYS });

  /** Despesa ou receita nova, paga na data do extrato. */
  const create = async (categoryId: string | null, extra: Partial<StatementCreateRow> = {}) => {
    // Spec 008: o que o titular já digitou é ligado por ele, não repetido
    if (!categoryId || (await manualEntry())) return false;
    return resolve({
      link: [],
      create: [
        {
          company_id: account.company_id,
          account_id: account.id,
          category_id: categoryId,
          transaction_type: type,
          status: 'paid',
          description: clamp(entry.description),
          amount,
          competence_date: entry.date,
          due_date: entry.date,
          payment_date: entry.date,
          ...extra,
        },
      ],
    });
  };
  const category = (code: string) => deps.statements.findCategory(tenantId, account.company_id, code);

  /** Liga a linha a um lançamento da cobrança; o extrato manda na conta, na data e no valor. */
  const link = async (row: StoredPaymentRow) => {
    if (row.account_id !== account.id) await deps.statements.moveToAccount(tenantId, row.id, account.id);
    return resolve({
      create: [],
      link: [
        {
          transaction_id: row.id,
          settle: row.status !== 'paid' || row.payment_date !== entry.date,
          ...(Math.abs(row.amount - amount) >= 0.01 ? { amount } : {}),
        },
      ],
    });
  };

  if (mapped.action === 'fee') return create(await category('2.2'));
  if (mapped.action === 'anticipation_fee') return create(await category('8.2'));
  if (mapped.action === 'anticipation_credit' || mapped.action === 'anticipation_debit') {
    return create(await deps.statements.ensureAnticipationCategory(tenantId, account.company_id));
  }

  const paymentId = entry.paymentId!;
  const chargeRows = () => deps.txStore.findByPayment(tenantId, 'asaas', paymentId);
  let rows = await chargeRows();

  if (mapped.action === 'charge_receipt') {
    if (!rows.some((r) => r.role === 'income')) {
      await ensureCharge(ctx, paymentId, { lineDate: entry.date, received: true });
      rows = await chargeRows();
    }
    const income = rows.find((r) => r.role === 'income');
    if (!income || income.status === 'canceled' || (await deps.statements.isLinked(tenantId, income.id))) return false;
    return link(income);
  }

  // Taxa da cobrança: o valor é o da linha
  if (!rows.some((r) => r.role === 'income')) {
    await ensureCharge(ctx, paymentId, { lineDate: entry.date });
    rows = await chargeRows();
  }
  const fee = rows.find((r) => r.role === 'fee');
  if (fee && fee.status !== 'canceled' && !(await deps.statements.isLinked(tenantId, fee.id))) return link(fee);
  // Segunda taxa da mesma cobrança: despesa própria, sem a chave
  if (fee) return create(await category('2.2'));
  return create(await category('2.2'), { external_source: 'asaas', external_ref: paymentId, external_role: 'fee' });
}

/**
 * Garante a receita da cobrança com a chave da spec 004. A cobrança nasce sem taxa: quem cria ou ajusta a
 * taxa é a linha `PAYMENT_FEE` (em cobrança antecipada o Asaas devolve `netValue` igual a `value`).
 */
async function ensureCharge(ctx: Context, paymentId: string, opts: { lineDate: string; received?: boolean }): Promise<void> {
  const { deps, run, source } = ctx;
  const payment = await source.getPayment(paymentId);
  const customerId = typeof payment.customer === 'string' ? payment.customer : '';
  if (customerId && ctx.customers[customerId] === undefined) {
    try {
      ctx.customers[customerId] = (await source.getCustomerName(customerId)) ?? '';
    } catch (err) {
      // Sem permissão ou cliente removido: a receita entra sem contraparte
      if (!(err instanceof ProviderError) || err.resumable) throw err;
      ctx.customers[customerId] = '';
    }
  }

  const now = deps.now();
  const mapped = mapAsaasPayment(payment, ctx.customers[customerId] || null, now);
  if (mapped.lifecycle === 'unknown') return;
  // Se o dinheiro está no extrato, ele chegou, mesmo que a cobrança tenha sido estornada depois
  const settled = !!opts.received || mapped.lifecycle === 'settled' || mapped.lifecycle === 'refunded';
  if (!settled && mapped.lifecycle !== 'open') return;

  const planned = planTransactionsForEvent({
    connection: ctx.connection,
    providerName: 'Asaas',
    normalized: {
      ...mapped.normalized,
      kind: settled ? 'payment_settled' : 'payment_pending',
      feeAmount: 0,
      netAmount: null,
      settlementDate: opts.received ? opts.lineDate : mapped.normalized.settlementDate,
    },
    categories: ctx.catalog.categories,
    products: ctx.catalog.products,
    todayISO: toISODateBR(undefined, now),
    accountId: run.account_id,
  });
  // Spec 008: receita que o titular já digitou à mão não é criada de novo, venha a linha do recebimento ou a da taxa
  const income = planned.find((row) => row.role === 'income');
  if (income && (await deps.txStore.findLegacy(run.tenant_id, 'asaas', paymentId)).length === 0) {
    const manual = await deps.statements.hasManualEntry(run.tenant_id, {
      accountId: run.account_id,
      type: 'income',
      amount: income.amount,
      date: opts.lineDate,
      toleranceDays: MANUAL_TOLERANCE_DAYS,
    });
    if (manual) return;
  }
  const outcome = await upsertPayment(deps.txStore, {
    tenantId: run.tenant_id,
    source: 'asaas',
    ref: paymentId,
    intent: settled ? 'settled' : 'open',
    planned: planned.map((row) => ({ ...row })),
  });
  // Inclusive a venda a receber, que fica sem linha (spec 015)
  if (outcome.action === 'created') await deps.statements.recordCreated(run.tenant_id, run.import_id!, outcome.ids);
}
