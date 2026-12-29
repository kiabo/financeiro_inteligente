import type { Category, ProductService } from '../../../src/modules/core/types.ts';
import { buildMonthlyWindows, validateHistoryPeriod } from '../../../src/modules/integrations/historyPeriod.ts';
import {
  HistoryRunError,
  finishRun,
  resumeRun,
  runningMessage,
  toPublicRun,
  type HistoryDeps,
  type PublicRun,
  type RunRecord,
} from '../history/historyRunner.ts';
import { upsertPayment, type StoredPaymentRow } from '../history/paymentUpsert.ts';
import { ProviderAuthError, ProviderError } from '../history/providerClients.ts';
import type { StatementResolution, StatementStore } from '../history/statementRunner.ts';
import { normalizeMercadoPagoPayment } from '../webhooks/adapters/mercadopago.ts';
import { roundMoney, toISODateBR } from '../webhooks/utils.ts';
import { planTransactionsForEvent, type IntegrationConnectionRow } from '../webhooks/webhookCore.ts';
import { mapMercadoPagoMovements, type MercadoPagoMovement } from './mapper.ts';

/**
 * Importação do extrato do Mercado Pago pela consulta de pagamentos (spec 011). Só lê.
 *
 * Um passo por página. As janelas são os meses do período sobre a data da **última atualização**, e a última vai até
 * hoje: assim entra o que foi criado, liberado ou estornado no período, mesmo que tenha mudado depois.
 */

const MAX_RUN_ERRORS = 50;
/** Dias de folga para reconhecer um lançamento digitado à mão (mesma da conciliação) */
const MANUAL_TOLERANCE_DAYS = 3;

type Obj = Record<string, unknown>;

export interface MercadoPagoStatementSource {
  identifyAccount(): Promise<string>;
  searchUpdated(params: { start: string; end: string; offset: number; limit?: number }): Promise<{ items: Obj[]; hasMore: boolean; advance?: number }>;
  getPayment(id: string): Promise<Obj>;
}

export interface MercadoPagoStatementStore extends StatementStore {
  /** Linhas da importação, quantas já resolvidas e a próxima posição livre */
  importStats(tenantId: string, importId: string): Promise<{ lines: number; resolved: number; nextIndex: number }>;
}

export interface MercadoPagoStatementDeps extends Pick<HistoryDeps, 'runs' | 'txStore' | 'audit' | 'now'> {
  statements: MercadoPagoStatementStore;
  createSource(apiKey: string): MercadoPagoStatementSource;
  loadCatalog(tenantId: string): Promise<{ categories: Category[]; products: ProductService[] }>;
  hash(text: string): string;
}

const formatBR = (iso: string) => iso.split('-').reverse().join('/');
const clamp = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 240) || 'Lançamento do extrato';
const safeMessage = (err: unknown): string => (err instanceof Error ? err.message : 'Erro inesperado.').replace(/\s+/g, ' ').slice(0, 200);

const importFor = (deps: MercadoPagoStatementDeps, run: RunRecord): Promise<string> =>
  deps.statements.createImport(run.tenant_id, {
    company_id: run.company_id,
    account_id: run.account_id,
    file_name: `Mercado Pago ${formatBR(run.period_start)} a ${formatBR(run.period_end)}`,
    file_sha256: deps.hash(`mercadopago-run:${run.id}`),
    period_start: run.period_start,
    period_end: run.period_end,
  });

export async function startMercadoPagoRun(
  deps: MercadoPagoStatementDeps,
  params: { tenantId: string; connection: IntegrationConnectionRow; apiKey: string | null; accountId: string; start: string; end: string }
): Promise<PublicRun> {
  const { tenantId, connection } = params;
  if (connection.provider !== 'mercadopago') throw new HistoryRunError('Conexão do Mercado Pago não encontrada.', 400);
  if (!params.apiKey) throw new HistoryRunError('Configure a chave de API desta conexão antes de importar as movimentações.', 400);
  if (!params.accountId) throw new HistoryRunError('Escolha a conta de destino da importação.', 400);

  const period = validateHistoryPeriod({ start: params.start, end: params.end, today: toISODateBR(undefined, deps.now()), provider: 'mercadopago' });
  if (!period.ok) throw new HistoryRunError(period.message, 400);

  const account = await deps.statements.getAccount(tenantId, params.accountId);
  if (!account || !connection.company_id || account.company_id !== connection.company_id) {
    throw new HistoryRunError('A conta de destino precisa ser uma conta da empresa desta conexão.', 400);
  }
  const active = await deps.runs.findRunning(tenantId, connection.id);
  if (active) throw new HistoryRunError(runningMessage(active.kind), 409, toPublicRun(active));

  // Testa a chave e descobre a conta dela antes de criar a execução
  let providerAccountId: string;
  try {
    const source = deps.createSource(params.apiKey);
    providerAccountId = await source.identifyAccount();
    await source.searchUpdated({ start: period.start, end: period.end, offset: 0, limit: 1 });
  } catch (err) {
    if (err instanceof ProviderError) throw new HistoryRunError(err.message, err.resumable ? 502 : 400);
    throw err;
  }

  let run = await deps.runs.create({
    tenant_id: tenantId,
    connection_id: connection.id,
    provider: 'mercadopago',
    company_id: connection.company_id,
    account_id: params.accountId,
    period_start: period.start,
    period_end: period.end,
    status: 'running',
    phase: 'payments',
    kind: 'statement',
    import_id: null,
    cursor: { window: 0, offset: 0, customersOffset: 0, providerAccountId },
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
  deps: MercadoPagoStatementDeps;
  run: RunRecord;
  connection: IntegrationConnectionRow;
  account: { id: string; company_id: string };
  catalog: { categories: Category[]; products: ProductService[] };
  todayISO: string;
}

/** A consulta nem sempre traz a lista de estornos: nesses casos, busca o pagamento. */
async function withRefunds(source: MercadoPagoStatementSource, payment: Obj): Promise<Obj> {
  const refunded =
    Number(payment.transaction_amount_refunded) > 0 || payment.status === 'refunded' || payment.status === 'charged_back';
  if (!refunded || (Array.isArray(payment.refunds) && payment.refunds.length > 0)) return payment;
  const detail = await source.getPayment(String(payment.id));
  return Array.isArray(detail.refunds) ? { ...payment, refunds: detail.refunds } : payment;
}

/** Contadores: criadas = linhas novas; atualizadas = resolvidas sozinhas; ignoradas = já importadas; à parte = antes do início ou zeradas. */
export async function stepMercadoPagoRun(
  deps: MercadoPagoStatementDeps,
  params: { tenantId: string; runId: string; connection: IntegrationConnectionRow; apiKey: string | null }
): Promise<PublicRun> {
  const { tenantId } = params;
  let run = await deps.runs.get(tenantId, params.runId);
  if (!run || run.connection_id !== params.connection.id || run.kind !== 'statement' || run.provider !== 'mercadopago') {
    throw new HistoryRunError('Importação não encontrada.', 404);
  }
  if (run.status === 'completed' || run.status === 'canceled') return toPublicRun(run);
  if (!params.apiKey) throw new HistoryRunError('Configure a chave de API desta conexão para continuar.', 400);
  run = await resumeRun(deps, run);

  const windows = buildMonthlyWindows(run.period_start, run.period_end);
  const window = windows[run.cursor.window];
  if (!window) return toPublicRun(await finishRun(deps, run));

  const account = await deps.statements.getAccount(tenantId, run.account_id);
  if (!account) throw new HistoryRunError('A conta de destino desta importação não existe mais.', 409);
  if (!run.import_id) run = await deps.runs.update(tenantId, run.id, { import_id: await importFor(deps, run) });
  const importId = run.import_id!;
  const source = deps.createSource(params.apiKey);
  const todayISO = toISODateBR(undefined, deps.now());
  const last = run.cursor.window === windows.length - 1;

  try {
    const ownId = run.cursor.providerAccountId || (await source.identifyAccount());
    const page = await source.searchUpdated({ start: window.start, end: last && todayISO > window.end ? todayISO : window.end, offset: run.cursor.offset });
    const ctx: Context = { deps, run, connection: params.connection, account, catalog: await deps.loadCatalog(tenantId), todayISO };

    const counts = { ignored: 0, marked_apart: 0, failed: 0 };
    const errors = [...run.errors];
    const fail = (ref: string, message: string) => {
      counts.failed += 1;
      // Só o id do pagamento: nem nomes, nem textos do extrato
      if (errors.length < MAX_RUN_ERRORS) errors.push({ ref, message });
    };

    const wanted: Array<{ movement: MercadoPagoMovement; payment: Obj }> = [];
    for (const raw of page.items) {
      const payment = await withRefunds(source, raw);
      const movements = mapMercadoPagoMovements(payment, ownId, todayISO);
      if (!movements) {
        fail(String(payment.id ?? '?'), 'Não foi possível saber se o dinheiro entrou ou saiu.');
        continue;
      }
      for (const movement of movements) {
        if (movement.date < run.period_start || movement.date > run.period_end) continue;
        // Antes da data de início o saldo inicial já resume tudo (spec 003)
        if (movement.amount === 0 || (account.opening_balance_date && movement.date < account.opening_balance_date)) {
          counts.marked_apart += 1;
          continue;
        }
        wanted.push({ movement, payment });
      }
    }

    const existing = new Map(
      (await deps.statements.findLines(tenantId, account.id, wanted.map((w) => w.movement.key))).map((l) => [l.line_key, l])
    );
    let nextIndex = (await deps.statements.importStats(tenantId, importId)).nextIndex;

    for (const { movement, payment } of wanted) {
      let line = existing.get(movement.key);
      // Linha de outra importação nunca é mexida, mesmo que o titular a tenha reaberto
      if (line && line.import_id !== importId) {
        counts.ignored += 1;
        continue;
      }
      if (!line) {
        line = await deps.statements.insertLine(tenantId, {
          import_id: importId,
          account_id: account.id,
          line_index: nextIndex++,
          line_date: movement.date,
          amount: movement.amount,
          description: movement.description,
          line_key: movement.key,
          operation_type: movement.operationType,
          counterparty_name: movement.counterparty,
          source_type: movement.sourceType,
          payment_ref: movement.paymentRef,
        });
        existing.set(movement.key, line);
      }
      if (line.resolution !== 'pending' || movement.action === 'queue') continue;
      try {
        await autoResolve(ctx, movement, payment, line.id);
      } catch (err) {
        if (err instanceof ProviderError && (err.resumable || err instanceof ProviderAuthError)) throw err;
        fail(String(payment.id), safeMessage(err));
      }
    }

    const stats = await deps.statements.importStats(tenantId, importId);
    await deps.statements.updateImport(tenantId, importId, {
      total_lines: stats.lines,
      status: stats.lines > stats.resolved ? 'reconciling' : 'completed',
    });

    const exhausted = !page.hasMore || page.items.length === 0;
    const cursor = {
      ...run.cursor,
      providerAccountId: ownId,
      window: exhausted ? run.cursor.window + 1 : run.cursor.window,
      offset: exhausted ? 0 : run.cursor.offset + (page.advance ?? page.items.length),
    };
    run = await deps.runs.update(tenantId, run.id, {
      cursor,
      count_created: stats.lines,
      count_updated: stats.resolved,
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
      run = await deps.runs.update(tenantId, run.id, { status: 'failed', last_error: err.message });
      return toPublicRun(run);
    }
    throw err;
  }
}

/** Resolve a linha quando há certeza; senão ela fica na fila. */
async function autoResolve(ctx: Context, movement: MercadoPagoMovement, payment: Obj, lineId: string): Promise<void> {
  const { deps, run, account } = ctx;
  const tenantId = run.tenant_id;
  const ref = movement.paymentRef!;
  const amount = roundMoney(Math.abs(movement.amount));
  const find = () => deps.txStore.findByPayment(tenantId, 'mercadopago', ref);
  const usable = async (row: StoredPaymentRow | undefined): Promise<boolean> =>
    !!row && row.status !== 'canceled' && !(await deps.statements.isLinked(tenantId, row.id));
  const settleOf = (row: StoredPaymentRow) => row.status !== 'paid' || row.payment_date !== movement.date;
  const move = async (row: StoredPaymentRow) => {
    if (row.account_id !== account.id) await deps.statements.moveToAccount(tenantId, row.id, account.id);
  };
  const resolve = (actions: Pick<StatementResolution, 'create' | 'link'>) =>
    deps.statements.resolve(tenantId, lineId, { resolution: 'apply', operation_type: movement.operationType, ...actions });

  let rows = await find();

  if (movement.action === 'refund') {
    const refund = rows.find((r) => r.role === 'refund');
    if (!refund || !(await usable(refund)) || Math.abs(refund.amount - amount) >= 0.01) return;
    await move(refund);
    return resolve({ create: [], link: [{ transaction_id: refund.id, settle: settleOf(refund) }] });
  }

  if (movement.action === 'sale' && !rows.some((r) => r.role === 'income')) {
    await createSale(ctx, movement, payment);
    rows = await find();
  }
  const income = rows.find((r) => r.role === 'income');
  if (!income || !(await usable(income))) return;
  const feeRow = rows.find((r) => r.role === 'fee');
  // Dinheiro de outro banco: a taxa é a que já estiver lançada; na venda, a do Mercado Pago
  const fee = movement.sale ? movement.sale.fee : feeRow && feeRow.status !== 'canceled' ? feeRow.amount : 0;
  if (Math.abs(roundMoney(income.amount - fee) - amount) >= 0.01) return;

  const link: StatementResolution['link'] = [{ transaction_id: income.id, settle: settleOf(income) }];
  const create: StatementResolution['create'] = [];
  if (fee > 0) {
    if (feeRow) {
      if (!(await usable(feeRow))) return;
      link.push({ transaction_id: feeRow.id, settle: settleOf(feeRow), ...(Math.abs(feeRow.amount - fee) >= 0.01 ? { amount: fee } : {}) });
    } else {
      const category = await deps.statements.findCategory(tenantId, account.company_id, '2.2');
      if (!category) return;
      create.push({
        company_id: account.company_id,
        account_id: account.id,
        category_id: category,
        transaction_type: 'expense',
        status: 'paid',
        description: clamp(`Taxa Mercado Pago: ${movement.description}`),
        amount: fee,
        competence_date: movement.date,
        due_date: movement.date,
        payment_date: movement.date,
        external_source: 'mercadopago',
        external_ref: ref,
        external_role: 'fee',
      });
    }
  } else if (feeRow && feeRow.status !== 'canceled') {
    // Há uma taxa lançada que o Mercado Pago não cobrou: o titular decide
    return;
  }
  await move(income);
  if (feeRow && fee > 0) await move(feeRow);
  return resolve({ link, create });
}

/** Receita cheia da venda, com a mesma chave do aviso automático e da importação de histórico. */
async function createSale(ctx: Context, movement: MercadoPagoMovement, payment: Obj): Promise<void> {
  const { deps, run } = ctx;
  const ref = movement.paymentRef!;
  const { normalized } = normalizeMercadoPagoPayment(payment, ref, deps.now());
  const planned = planTransactionsForEvent({
    connection: ctx.connection,
    providerName: 'Mercado Pago',
    // Sem taxa: quem a lança é a linha do extrato, junto com a ligação
    normalized: { ...normalized, kind: 'payment_settled', grossAmount: movement.sale!.gross, feeAmount: 0, netAmount: null, settlementDate: movement.date },
    categories: ctx.catalog.categories,
    products: ctx.catalog.products,
    todayISO: ctx.todayISO,
    accountId: run.account_id,
  });
  const income = planned.find((row) => row.role === 'income');
  if (!income) return;
  // Spec 008: receita que o titular já digitou à mão não é criada de novo
  if ((await deps.txStore.findLegacy(run.tenant_id, 'mercadopago', ref)).length === 0) {
    const manual = await deps.statements.hasManualEntry(run.tenant_id, {
      accountId: run.account_id,
      type: 'income',
      amount: income.amount,
      date: movement.date,
      toleranceDays: MANUAL_TOLERANCE_DAYS,
    });
    if (manual) return;
  }
  const outcome = await upsertPayment(deps.txStore, {
    tenantId: run.tenant_id,
    source: 'mercadopago',
    ref,
    intent: 'settled',
    planned: planned.map((row) => ({ ...row })),
  });
  if (outcome.action === 'created') await deps.statements.recordCreated(run.tenant_id, run.import_id!, outcome.ids);
}
