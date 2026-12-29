import { assert, assertEqual, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import type { Category } from '../../src/modules/core/types.ts';
import { HistoryRunError, type PublicRun } from '../integrations/history/historyRunner.ts';
import { mapAsaasPayment } from '../integrations/history/mappers.ts';
import { upsertPayment } from '../integrations/history/paymentUpsert.ts';
import { ProviderAuthError, ProviderRateLimitError, ProviderRequestError, type AsaasStatementEntry } from '../integrations/history/providerClients.ts';
import { startStatementRun, stepStatementRun, type StatementDeps, type StatementSource } from '../integrations/history/statementRunner.ts';
import { planTransactionsForEvent, type IntegrationConnectionRow } from '../integrations/webhooks/webhookCore.ts';
import { MemoryRunStore } from './helpers/memoryRuns.ts';
import { MemoryStatementStore } from './helpers/memoryStatement.ts';
import { MemoryTransactionStore } from './helpers/memoryStore.ts';

const T = 'tenant-1';
const ACC = 'acc-asaas';
const COMP = 'comp-1';
const NOW = new Date('2026-12-25T15:00:00Z');
const KEY = '$aact_prod_CHAVE_DE_EXEMPLO_123';
const OPENING_DATE = '2026-11-27';
const OPENING = 1000;
const cents = (n: number) => Math.round(n * 100) / 100;
const eq = <V>(actual: V, expected: V, what = 'valor') => assertEqual(actual, expected, what);

const connection: IntegrationConnectionRow = {
  id: 'conn-1', tenant_id: T, provider: 'asaas', label: 'Asaas', company_id: COMP, account_id: ACC,
  webhook_secret_id: null, signing_secret_encrypted: null, credentials_encrypted: null, config: {}, status: 'active',
};

/** Extrato fictício. O saldo é acumulado a partir do saldo na véspera da data de início. */
function statement(): AsaasStatementEntry[] {
  let balance = OPENING - 10;
  const e = (n: number, date: string, type: string, value: number, paymentId: string | null = null, description = `Movimentação ${n}`) => {
    balance = cents(balance + value);
    return { id: `ftn_${String(n).padStart(2, '0')}`, value, balance, type, date, description, paymentId };
  };
  return [
    e(0, '2026-11-26', 'PAYMENT_RECEIVED', 10, 'pay_old'),
    e(1, '2026-11-28', 'PAYMENT_RECEIVED', 100, 'pay_new'),
    e(2, '2026-11-28', 'PAYMENT_FEE', -3, 'pay_new'),
    e(3, '2026-11-28', 'PAYMENT_MESSAGING_NOTIFICATION_FEE', -0.99, 'pay_new'),
    e(4, '2026-12-01', 'RECEIVABLE_ANTICIPATION_GROSS_CREDIT', 200),
    e(5, '2026-12-01', 'RECEIVABLE_ANTICIPATION_FEE', -5),
    e(6, '2026-12-05', 'PAYMENT_RECEIVED', 200, 'pay_ant'),
    e(7, '2026-12-05', 'PAYMENT_FEE', -6, 'pay_ant'),
    e(8, '2026-12-05', 'RECEIVABLE_ANTICIPATION_DEBIT', -200),
    e(9, '2026-12-06', 'TRANSFER', -50, null, 'Transação via Pix com chave para Favorecido Exemplo'),
    e(10, '2026-12-07', 'ASAAS_CARD_TRANSACTION', -20, null, 'Transação com o cartão Débito Exemplo'),
    e(11, '2026-12-08', 'TIPO_QUE_AINDA_NAO_EXISTE', -1),
    e(12, '2026-12-10', 'PAYMENT_REVERSAL', -100, 'pay_new'),
  ];
}
const RESOLVED = ['01', '02', '03', '04', '05', '06', '07', '08'];
const QUEUED = ['09', '10', '11', '12'];

const charge = (id: string, value: number, over: Record<string, unknown> = {}) => ({
  id, status: 'RECEIVED', value, netValue: value, billingType: 'CREDIT_CARD', customer: 'cus_1', description: `Cobrança ${id}`,
  dateCreated: '2026-11-20', dueDate: '2026-12-05', paymentDate: '2026-12-05', creditDate: '2026-12-05', ...over,
});

class FakeSource implements StatementSource {
  entries = statement();
  charges: Record<string, Record<string, unknown>> = { pay_new: charge('pay_new', 100), pay_ant: charge('pay_ant', 200) };
  readonly pageSize = 4;
  failOn: { payment: string; error: Error } | null = null;
  listError: Error | null = null;
  customerError: Error | null = null;

  async listStatement(params: { start: string; end: string; offset: number }) {
    if (this.listError) throw this.listError;
    const inWindow = this.entries.filter((e) => e.date >= params.start && e.date <= params.end);
    const items = inWindow.slice(params.offset, params.offset + this.pageSize);
    return { items, hasMore: params.offset + items.length < inWindow.length };
  }
  async getPayment(id: string) {
    if (this.failOn?.payment === id) {
      const { error } = this.failOn;
      this.failOn = null;
      throw error;
    }
    const found = this.charges[id];
    if (!found) throw new ProviderRequestError('O Asaas recusou a consulta (erro 404).', false);
    return found;
  }
  async getCustomerName() {
    if (this.customerError) throw this.customerError;
    return 'Cliente Secreto';
  }
}

const category = (code: string): Category => ({ id: `cat-${code}`, company_id: COMP, code }) as Category;

function setup() {
  const source = new FakeSource();
  const runs = new MemoryRunStore();
  const txStore = new MemoryTransactionStore();
  const statements = new MemoryStatementStore(txStore);
  statements.accounts.set(ACC, { id: ACC, company_id: COMP, opening_balance_date: OPENING_DATE });
  statements.accounts.set('acc-outra', { id: 'acc-outra', company_id: 'comp-2', opening_balance_date: null });
  for (const code of ['2.2', '8.2']) statements.categories.set(`${COMP}:${code}`, `cat-${code}`);
  const deps: StatementDeps = {
    runs,
    txStore,
    statements,
    createStatementSource: () => source,
    loadCatalog: async () => ({ categories: ['1.1', '2.2'].map(category), products: [] }),
    audit: async () => undefined,
    now: () => NOW,
    hash: (text) => `sha:${text}`,
  };
  return { deps, source, runs, txStore, statements };
}
type Env = ReturnType<typeof setup>;

const start = (env: Env, from = '2026-11-01', to = '2026-12-25', accountId = ACC, conn = connection) =>
  startStatementRun(env.deps, { tenantId: T, connection: conn, apiKey: KEY, accountId, start: from, end: to });

async function runImport(env: Env, from?: string, to?: string): Promise<PublicRun> {
  let run = await start(env, from, to);
  for (let step = 0; step < 30 && run.status === 'running'; step += 1) {
    run = await stepStatementRun(env.deps, { tenantId: T, runId: run.id, connection, apiKey: KEY });
  }
  return run;
}

type Row = MemoryTransactionStore['rows'][number] & { transaction_type?: string; category_id?: string | null };
const rows = (env: Env) => env.txStore.rows as Row[];
const typeOf = (r: Row) => r.transaction_type ?? (r.external_role === 'income' ? 'income' : 'expense');
const balanceOf = (env: Env) =>
  cents(rows(env).filter((r) => r.status === 'paid' && r.account_id === ACC).reduce((s, r) => s + (typeOf(r) === 'income' ? r.amount : -r.amount), OPENING));
const lineOf = (env: Env, n: string) => env.statements.lines.find((l) => l.line_key === `asaas:ftn_${n}`)!;
const txOfLine = (env: Env, n: string) =>
  env.statements.links.filter((l) => l.line_id === lineOf(env, n).id).map((l) => rows(env).find((r) => r.id === l.transaction_id)!);

/** A cobrança já importada pela spec 004 (pendente, com a taxa calculada de `value - netValue`). */
async function importedCharge(env: Env, id: string, over: Record<string, unknown> = {}, accountId = ACC) {
  const mapped = mapAsaasPayment(charge(id, 200, { status: 'CONFIRMED', netValue: 194.5, estimatedCreditDate: '2026-12-05', creditDate: undefined, ...over }), 'Cliente Secreto', NOW);
  const planned = planTransactionsForEvent({ connection, providerName: 'Asaas', normalized: mapped.normalized, categories: [], products: [], todayISO: '2026-11-30', accountId });
  await upsertPayment(env.txStore, { tenantId: T, source: 'asaas', ref: id, intent: 'open', planned: planned.map((p) => ({ ...p })) });
}

/** Webhook ou histórico chegando depois: cobrança recebida com a taxa calculada. */
async function lateSettlement(env: Env, id: string, value: number) {
  const mapped = mapAsaasPayment(charge(id, value, { netValue: value - 3 }), 'Cliente Secreto', NOW);
  const planned = planTransactionsForEvent({ connection, providerName: 'Asaas', normalized: mapped.normalized, categories: [], products: [], todayISO: '2026-12-25', accountId: ACC });
  return upsertPayment(env.txStore, { tenantId: T, source: 'asaas', ref: id, intent: 'settled', planned: planned.map((p) => ({ ...p })) });
}

const rejects = async (fn: () => Promise<unknown>): Promise<HistoryRunError> => {
  try {
    await fn();
  } catch (err) {
    assert(err instanceof HistoryRunError, `erro inesperado: ${String(err)}`);
    return err;
  }
  throw new Error('era esperado erro');
};

const cases: TestCase[] = [
  // ---------------------------------------------------------------- gravação das linhas
  ['uma linha por movimentação, com contagem e somas iguais às do extrato (CA1, CA13)', async () => {
    const env = setup();
    const run = await runImport(env);
    eq(run.status, 'completed');
    const expected = statement().slice(1);
    eq(env.statements.lines.length, expected.length, 'linhas');
    const sum = (values: number[], positive: boolean) => cents(values.filter((v) => v > 0 === positive).reduce((s, v) => s + v, 0));
    const got = env.statements.lines.map((l) => l.amount);
    eq(sum(got, true), sum(expected.map((e) => e.value), true), 'entradas');
    eq(sum(got, false), sum(expected.map((e) => e.value), false), 'saídas');
    eq(JSON.stringify(run.counts), JSON.stringify({ created: 12, updated: 8, ignored: 0, marked_apart: 1, failed: 0 }), 'resumo');
  }],
  ['o certo é resolvido e o resto fica na fila, com o tipo da lista (CA7, CA8)', async () => {
    const env = setup();
    await runImport(env);
    for (const n of RESOLVED) assert(lineOf(env, n).resolution !== 'pending', `ftn_${n} deveria estar resolvida`);
    for (const n of QUEUED) eq(lineOf(env, n).resolution, 'pending', `ftn_${n}`);
    eq(lineOf(env, '09').counterparty_name, 'Favorecido Exemplo', 'favorecido');
    eq([lineOf(env, '09').operation_type, lineOf(env, '10').operation_type, lineOf(env, '11').operation_type, lineOf(env, '12').operation_type].join(), 'pix_sent,purchase,other,refund');
    eq(lineOf(env, '12').payment_ref, 'pay_new', 'cobrança do estorno');
  }],
  ['linhas anteriores à data de início não entram; saldo e saldo na véspera ficam na importação (CA10)', async () => {
    const env = setup();
    await runImport(env);
    assert(!env.statements.lines.some((l) => l.line_date < OPENING_DATE), 'nada antes do início');
    const imp = env.statements.imports[0]!;
    eq(imp.source_balance, statement().at(-1)!.balance!, 'saldo');
    eq(imp.source_balance_date, '2026-12-10', 'data do saldo');
    eq(imp.source_opening_balance, OPENING, 'véspera');
    eq(imp.total_lines, 12);
    eq(imp.status, 'reconciling');
  }],
  ['período que começa depois da data de início não informa o saldo na véspera', async () => {
    const env = setup();
    await runImport(env, '2026-12-01', '2026-12-25');
    eq(env.statements.imports[0]!.source_opening_balance, undefined);
  }],

  // ---------------------------------------------------------------- o que o desfazer pode apagar (spec 015)
  ['anota as vendas que criou e não a que já existia (spec 015, CA4, CA5, CA7)', async () => {
    const env = setup();
    await importedCharge(env, 'pay_ant');
    const before = rows(env).map((r) => r.id);
    await runImport(env);
    const imp = env.statements.imports[0]!;
    const created = rows(env).filter((r) => r.external_ref === 'pay_new' && r.external_role === 'income').map((r) => r.id);
    eq((imp.created_transaction_ids ?? []).join(), created.join(), 'só a venda nova');
    env.statements.undo(imp.id);
    eq(rows(env).map((r) => r.id).join(), before.join(), 'fica só o que já existia');
    await runImport(env);
    eq(rows(env).filter((r) => r.external_ref === 'pay_new' && r.external_role === 'income').length, 1, 'recriada uma vez');
  }],
  ['venda a receber criada pela linha da taxa também é anotada, mesmo sem linha própria (spec 015, CA7)', async () => {
    const env = setup();
    env.source.entries = statement().filter((e) => e.id === 'ftn_02');
    env.source.charges.pay_new = charge('pay_new', 100, { status: 'CONFIRMED', creditDate: undefined, paymentDate: undefined, estimatedCreditDate: '2026-12-30' });
    await runImport(env);
    const income = rows(env).find((r) => r.external_ref === 'pay_new' && r.external_role === 'income')!;
    eq(income.status, 'pending', 'a receber');
    assert((env.statements.imports[0]!.created_transaction_ids ?? []).includes(income.id), 'anotada');
    eq(env.statements.links.filter((l) => l.transaction_id === income.id).length, 0, 'sem linha');
  }],

  // ---------------------------------------------------------------- repetição
  ['reimportar o mesmo período ou um sobreposto: 0 linhas e 0 lançamentos novos (CA2)', async () => {
    const env = setup();
    await runImport(env);
    const before = [env.statements.lines.length, rows(env).length, env.statements.links.length].join();
    for (const [from, to] of [['2026-11-01', '2026-12-25'], ['2026-12-01', '2026-12-07']] as const) {
      const run = await runImport(env, from, to);
      eq(run.status, 'completed');
      eq(run.counts.created, 0, 'linhas novas');
      assert(run.counts.ignored > 0, 'já importadas');
    }
    eq([env.statements.lines.length, rows(env).length, env.statements.links.length].join(), before);
  }],
  ['linha reaberta pelo titular não é resolvida de novo por uma reimportação (CA2)', async () => {
    const env = setup();
    await runImport(env);
    lineOf(env, '03').resolution = 'pending';
    const before = rows(env).length;
    await runImport(env);
    eq(lineOf(env, '03').resolution, 'pending');
    eq(rows(env).length, before);
  }],

  // ---------------------------------------------------------------- cobranças e taxas
  ['cobrança ausente cria uma única receita, sem taxa calculada; histórico e webhook depois não duplicam (CA4)', async () => {
    const env = setup();
    await runImport(env);
    const charges = () => rows(env).filter((r) => r.external_ref === 'pay_new');
    eq(charges().map((r) => `${r.external_role}:${r.amount}:${r.status}`).sort().join(), 'fee:3:paid,income:100:paid');
    eq(charges().find((r) => r.external_role === 'income')!.payment_date, '2026-11-28', 'data do extrato');
    eq((await lateSettlement(env, 'pay_new', 100)).action, 'ignored');
    eq(charges().length, 2);
  }],
  ['cobrança já importada é ligada e paga, sem lançamento novo; a taxa passa a ter o valor do extrato (CA3, CA5)', async () => {
    const env = setup();
    await importedCharge(env, 'pay_ant');
    await runImport(env);
    const ofCharge = rows(env).filter((r) => r.external_ref === 'pay_ant');
    eq(ofCharge.length, 2, 'só receita e taxa');
    eq(ofCharge.map((r) => `${r.external_role}:${r.amount}:${r.status}:${r.payment_date}`).sort().join(), 'fee:6:paid:2026-12-05,income:200:paid:2026-12-05');
    eq(txOfLine(env, '06')[0]!.external_role, 'income');
    eq(txOfLine(env, '07')[0]!.external_role, 'fee');
    eq((await lateSettlement(env, 'pay_ant', 200)).action, 'ignored');
  }],
  ['cobrança lançada em outra conta passa para a conta do extrato', async () => {
    const env = setup();
    await importedCharge(env, 'pay_ant', {}, 'acc-webhook');
    await runImport(env);
    assert(rows(env).filter((r) => r.external_ref === 'pay_ant').every((r) => r.account_id === ACC), 'conta do extrato');
    eq(lineOf(env, '06').resolution, 'confirmed');
  }],
  ['segunda taxa da mesma cobrança vira despesa própria, sem a chave (CA5)', async () => {
    const env = setup();
    env.source.entries.push({ id: 'ftn_13', value: -2, balance: 0, type: 'PAYMENT_FEE', date: '2026-12-11', description: 'Outra taxa', paymentId: 'pay_new' });
    await runImport(env);
    eq(rows(env).filter((r) => r.external_ref === 'pay_new' && r.external_role === 'fee').length, 1);
    eq(txOfLine(env, '13')[0]!.external_ref, null);
  }],
  ['lançamento digitado à mão deixa a linha na fila, sem criar outro (spec 008)', async () => {
    const env = setup();
    const manual = (id: string, type: string, amount: number, date: string) =>
      rows(env).push({ id, tenant_id: T, role: 'income', status: 'paid', account_id: ACC, amount, due_date: date, payment_date: date, notes: null, external_source: null, external_ref: null, external_role: null, transaction_type: type });
    manual('m1', 'income', 100, '2026-11-30');
    manual('m2', 'expense', 0.99, '2026-11-28');
    await runImport(env);
    eq(lineOf(env, '01').resolution, 'pending', 'recebimento');
    eq(lineOf(env, '03').resolution, 'pending', 'tarifa');
    assert(!rows(env).some((r) => r.external_ref === 'pay_new' && r.external_role === 'income'), 'receita não criada');
  }],
  ['receita cancelada ou cobrança que o Asaas não devolve ficam na fila', async () => {
    const env = setup();
    await importedCharge(env, 'pay_ant', { deleted: true });
    rows(env).forEach((r) => { if (r.external_ref === 'pay_ant') r.status = 'canceled'; });
    delete env.source.charges.pay_new;
    const run = await runImport(env);
    eq(lineOf(env, '06').resolution, 'pending', 'cancelada');
    eq(lineOf(env, '01').resolution, 'pending', 'ausente');
    assert(run.counts.failed > 0 && run.errors.every((e) => e.ref.startsWith('ftn_')), 'erro só com o id da movimentação');
  }],

  // ---------------------------------------------------------------- antecipação e saldo
  ['antecipação: crédito e baixa na 7.5, taxa na 8.2, receita da cobrança uma só vez (CA6)', async () => {
    const env = setup();
    await importedCharge(env, 'pay_ant');
    await runImport(env);
    eq([txOfLine(env, '04')[0]!.category_id, txOfLine(env, '08')[0]!.category_id, txOfLine(env, '05')[0]!.category_id].join(), `cat-${COMP}-7.5,cat-${COMP}-7.5,cat-8.2`);
    eq([typeOf(txOfLine(env, '04')[0]!), typeOf(txOfLine(env, '08')[0]!)].join(), 'income,expense');
    eq(rows(env).filter((r) => r.external_ref === 'pay_ant' && r.external_role === 'income').length, 1);
  }],
  ['com a fila resolvida, o saldo do sistema é o do Asaas (CA9)', async () => {
    const env = setup();
    await runImport(env);
    for (const n of QUEUED) {
      const line = lineOf(env, n);
      await env.statements.resolve(T, line.id, {
        resolution: 'apply', operation_type: line.operation_type, link: [],
        create: [{ company_id: COMP, account_id: ACC, category_id: 'cat-x', transaction_type: 'expense', status: 'paid', description: 'Decidido pelo titular', amount: -line.amount, competence_date: line.line_date, due_date: line.line_date, payment_date: line.line_date }],
      });
    }
    eq(balanceOf(env), env.statements.imports[0]!.source_balance!);
  }],

  // ---------------------------------------------------------------- falhas e privacidade
  ['falha no meio: a execução fica retomável e a retomada não perde nem repete (CA11)', async () => {
    const env = setup();
    env.source.failOn = { payment: 'pay_ant', error: new ProviderRateLimitError('O limite de consultas do Asaas foi atingido.') };
    let run = await runImport(env);
    eq(run.status, 'failed');
    for (let step = 0; step < 20 && run.status !== 'completed'; step += 1) {
      run = await stepStatementRun(env.deps, { tenantId: T, runId: run.id, connection, apiKey: KEY });
    }
    eq(run.status, 'completed');
    eq(JSON.stringify(run.counts), JSON.stringify({ created: 12, updated: 8, ignored: 0, marked_apart: 1, failed: 0 }), 'mesmo resumo');
    eq(env.statements.lines.length, 12);
    eq(env.statements.links.length, 8);
    eq(env.statements.imports.length, 1);
  }],
  ['erro do banco numa linha conta como erro e não interrompe', async () => {
    const env = setup();
    env.statements.failResolveFor = 'asaas:ftn_03';
    const run = await runImport(env);
    eq(run.status, 'completed');
    eq(run.counts.failed, 1);
    eq(lineOf(env, '03').resolution, 'pending');
  }],
  ['sem permissão para o cliente, a receita entra sem contraparte', async () => {
    const env = setup();
    env.source.customerError = new ProviderAuthError('recusado');
    const run = await runImport(env);
    eq(run.status, 'completed');
    eq(env.txStore.inserted.find((r) => r.role === 'income')!.counterparty_name, null);
  }],
  ['chave recusada, provedor errado, conta de outra empresa e execução repetida são recusados (CA11)', async () => {
    const env = setup();
    env.source.listError = new ProviderAuthError('recusado');
    const denied = await rejects(() => start(env));
    assert(/permissão/.test(denied.message) && denied.httpStatus === 400 && !denied.message.includes('CHAVE_DE_EXEMPLO'), denied.message);
    env.source.listError = null;
    eq((await rejects(() => start(env, undefined, undefined, ACC, { ...connection, provider: 'mercadopago' }))).httpStatus, 400);
    eq((await rejects(() => start(env, undefined, undefined, 'acc-outra'))).httpStatus, 400);
    eq(env.runs.runs.length, 0, 'nada criado');
    await start(env);
    eq((await rejects(() => start(env))).httpStatus, 409);
  }],
  ['resumo, erros e mensagem de falha não têm nomes nem textos do extrato (CA12)', async () => {
    const env = setup();
    env.statements.failResolveFor = 'asaas:ftn_03';
    const run = await runImport(env);
    const shown = JSON.stringify(run);
    assert(!/Secreto|Favorecido|Movimentação|CHAVE/.test(shown), shown);
  }],
];

export const runStatementRunnerTests = (): Promise<TestCaseResult[]> => runCases(cases);
