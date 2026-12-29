import { assert, assertEqual, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import type { Category } from '../../src/modules/core/types.ts';
import { HistoryRunError, type PublicRun } from '../integrations/history/historyRunner.ts';
import { mapMercadoPagoPayment } from '../integrations/history/mappers.ts';
import { upsertPayment } from '../integrations/history/paymentUpsert.ts';
import { ProviderAuthError, ProviderRateLimitError } from '../integrations/history/providerClients.ts';
import {
  startMercadoPagoRun,
  stepMercadoPagoRun,
  type MercadoPagoStatementDeps,
  type MercadoPagoStatementSource,
} from '../integrations/mercadopago/statementRunner.ts';
import { planTransactionsForEvent, type IntegrationConnectionRow } from '../integrations/webhooks/webhookCore.ts';
import { MemoryRunStore } from './helpers/memoryRuns.ts';
import { MemoryStatementStore } from './helpers/memoryStatement.ts';
import { MemoryTransactionStore } from './helpers/memoryStore.ts';
import { OWN, moneyIn, pixSent, purchase, sale } from './helpers/mercadoPagoPayments.ts';

const T = 'tenant-1';
const ACC = 'acc-mp';
const COMP = 'comp-1';
const NOW = new Date('2026-12-29T15:00:00Z');
const KEY = 'APP_USR-CHAVE_DE_EXEMPLO-777';
const OPENING_DATE = '2026-05-01';
const eq = <V>(actual: V, expected: V, what = 'valor') => assertEqual(actual, expected, what);
const cents = (n: number) => Math.round(n * 100) / 100;

const connection: IntegrationConnectionRow = {
  id: 'conn-1', tenant_id: T, provider: 'mercadopago', label: 'Mercado Pago', company_id: COMP, account_id: ACC,
  webhook_secret_id: null, signing_secret_encrypted: null, credentials_encrypted: null, config: {}, status: 'active',
};

type Obj = Record<string, unknown>;

function payments(): Obj[] {
  return [
    purchase(100, '2026-04-20', 96.99), // antes da data de início
    moneyIn(101, '2026-05-04', 50),
    purchase(102, '2026-05-07', 148.06, 5.18),
    sale(103, '2026-05-10', 100, 3.99),
    pixSent(104, '2026-06-03', 20),
    purchase(105, '2026-06-05', 10, 0, { payment_type_id: 'credit_card' }), // não passa pelo saldo
    sale(106, '2026-06-10', 40),
  ];
}
const KEYS = ['101', '102', '103', '104', '106'].map((id) => `mercadopago:${id}`);

class FakeSource implements MercadoPagoStatementSource {
  items = payments();
  pageSize = 3;
  details: Record<string, Obj> = {};
  error: Error | null = null;
  failAtOffset: { offset: number; error: Error } | null = null;
  searches: Array<{ start: string; end: string; offset: number }> = [];

  async identifyAccount() {
    if (this.error) throw this.error;
    return OWN;
  }
  async searchUpdated(params: { start: string; end: string; offset: number; limit?: number }) {
    if (this.error) throw this.error;
    if (this.failAtOffset?.offset === params.offset && params.limit === undefined) {
      const { error } = this.failAtOffset;
      this.failAtOffset = null;
      throw error;
    }
    this.searches.push(params);
    const inWindow = this.items.filter((p) => {
      const day = String(p.date_last_updated).slice(0, 10);
      return day >= params.start && day <= params.end;
    });
    const items = inWindow.slice(params.offset, params.offset + (params.limit ?? this.pageSize));
    return { items, hasMore: params.offset + items.length < inWindow.length };
  }
  async getPayment(id: string) {
    return this.details[id]!;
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
  statements.categories.set(`${COMP}:2.2`, 'cat-2.2');
  const deps: MercadoPagoStatementDeps = {
    runs,
    txStore,
    statements,
    createSource: () => source,
    loadCatalog: async () => ({ categories: ['1.1', '2.2'].map(category), products: [] }),
    audit: async () => undefined,
    now: () => NOW,
    hash: (value) => `sha:${value}`,
  };
  return { deps, source, runs, txStore, statements };
}
type Env = ReturnType<typeof setup>;

const start = (env: Env, from = '2026-04-01', to = '2026-12-29', accountId = ACC, conn = connection) =>
  startMercadoPagoRun(env.deps, { tenantId: T, connection: conn, apiKey: KEY, accountId, start: from, end: to });
const step = (env: Env, id: string) => stepMercadoPagoRun(env.deps, { tenantId: T, runId: id, connection, apiKey: KEY });

async function drive(env: Env, run: PublicRun): Promise<PublicRun> {
  let current = run;
  for (let i = 0; i < 40 && current.status === 'running'; i += 1) current = await step(env, current.id);
  return current;
}
const runImport = async (env: Env, from?: string, to?: string) => drive(env, await start(env, from, to));

type Row = MemoryTransactionStore['rows'][number] & { transaction_type?: string };
const rows = (env: Env) => env.txStore.rows as Row[];
const lineOf = (env: Env, id: string) => env.statements.lines.find((l) => l.line_key === `mercadopago:${id}`)!;
const txOfLine = (env: Env, id: string) =>
  env.statements.links.filter((l) => l.line_id === lineOf(env, id).id).map((l) => rows(env).find((r) => r.id === l.transaction_id)!);
const describe = (list: Row[]) => list.map((r) => `${r.external_role}:${r.amount}:${r.status}`).sort().join(' ');

/** A venda já lançada pelo aviso automático ou por "Importar histórico". */
async function already(env: Env, payment: Obj, accountId = ACC) {
  const mapped = mapMercadoPagoPayment(payment, NOW, OWN);
  const planned = planTransactionsForEvent({ connection, providerName: 'Mercado Pago', normalized: mapped.normalized, categories: [], products: [], todayISO: '2026-12-29', accountId });
  return upsertPayment(env.txStore, { tenantId: T, source: 'mercadopago', ref: String(payment.id), intent: 'settled', planned: planned.map((p) => ({ ...p })) });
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
  ['uma linha por movimentação que altera o saldo, com os valores do extrato (CA1, CA7)', async () => {
    const env = setup();
    const run = await runImport(env);
    eq(run.status, 'completed');
    eq(env.statements.lines.map((l) => l.line_key).join(), KEYS.join(), 'linhas');
    eq(env.statements.lines.map((l) => l.amount).join(), '50,-153.24,96.01,-20,40', 'valores');
    eq(JSON.stringify(run.counts), JSON.stringify({ created: 5, updated: 2, ignored: 0, marked_apart: 1, failed: 0 }), 'resumo');
    const imp = env.statements.imports[0]!;
    eq(imp.total_lines, 5);
    eq(imp.status, 'reconciling');
    eq(imp.source_balance, undefined, 'a consulta não informa o saldo');
  }],
  ['reimportar o mesmo período ou um sobreposto não repete nada (CA2)', async () => {
    const env = setup();
    await runImport(env);
    const [lines, tx] = [env.statements.lines.length, rows(env).length];
    const again = await runImport(env);
    eq(again.counts.created, 0);
    eq(again.counts.ignored, 5);
    await runImport(env, '2026-05-05', '2026-06-30');
    eq(env.statements.lines.length, lines, 'linhas');
    eq(rows(env).length, tx, 'lançamentos');
  }],
  ['venda nova: receita cheia e taxa, ligadas à linha; o resto fica na fila (CA4, CA5)', async () => {
    const env = setup();
    await runImport(env);
    eq(describe(txOfLine(env, '103')), 'fee:3.99:paid income:100:paid');
    eq(describe(txOfLine(env, '106')), 'income:40:paid');
    for (const id of ['101', '102', '104']) eq(lineOf(env, id).resolution, 'pending', id);
    eq([lineOf(env, '101').operation_type, lineOf(env, '102').operation_type, lineOf(env, '104').operation_type].join(), 'transfer,purchase,pix_sent');
    eq(rows(env).length, 3, 'nada além das vendas');
  }],
  ['venda já lançada é ligada, sem repetir; aviso ou histórico depois também não (CA3, CA4)', async () => {
    const env = setup();
    await already(env, sale(103, '2026-05-10', 100, 3.99), 'acc-recebimentos');
    await runImport(env);
    eq(describe(txOfLine(env, '103')), 'fee:3.99:paid income:100:paid');
    assert(txOfLine(env, '103').every((r) => r.account_id === ACC), 'na conta do extrato');
    eq(rows(env).filter((r) => r.external_ref === '103').length, 2);
    await already(env, sale(103, '2026-05-10', 100, 3.99));
    await already(env, sale(106, '2026-06-10', 40));
    eq(rows(env).length, 3, 'aviso depois não duplica');
  }],
  ['taxa diferente da estimada é ajustada ao extrato; conta que não fecha fica na fila (CA4)', async () => {
    const env = setup();
    await already(env, sale(103, '2026-05-10', 100, 5));
    await already(env, sale(106, '2026-06-10', 45));
    await runImport(env);
    eq(describe(txOfLine(env, '103')), 'fee:3.99:paid income:100:paid');
    eq(lineOf(env, '106').resolution, 'pending', 'valor diferente');
  }],
  ['venda que o titular já digitou à mão não é criada de novo', async () => {
    const env = setup();
    rows(env).push({ id: 'manual', tenant_id: T, account_id: ACC, transaction_type: 'income', status: 'paid', amount: 40, due_date: '2026-06-10', payment_date: '2026-06-10', external_source: null, external_ref: null, external_role: null } as unknown as Row);
    await runImport(env);
    eq(lineOf(env, '106').resolution, 'pending');
    eq(rows(env).filter((r) => r.external_ref === '106').length, 0);
  }],
  ['dinheiro de outro banco não cria receita; se ela já existe (lançada antes da spec 015), é ligada (CA5)', async () => {
    const env = setup();
    await runImport(env);
    eq(rows(env).filter((r) => r.external_ref === '101').length, 0);
    const other = setup();
    // O histórico já não a cria: simula a gravada por ele antes
    await already(other, sale(101, '2026-05-04', 50));
    await runImport(other);
    eq(describe(txOfLine(other, '101')), 'income:50:paid');
  }],
  ['anota só a venda que criou; desfazendo, importar de novo cria uma vez (spec 015, CA4, CA6)', async () => {
    const env = setup();
    await already(env, sale(106, '2026-06-10', 40));
    const before = rows(env).map((r) => r.id);
    await runImport(env);
    const imp = env.statements.imports[0]!;
    const income = rows(env).find((r) => r.external_ref === '103' && r.external_role === 'income')!;
    eq((imp.created_transaction_ids ?? []).join(), income.id, 'só a venda 103');
    env.statements.undo(imp.id);
    eq(rows(env).map((r) => r.id).join(), before.join(), 'fica só o que já existia');
    await runImport(env);
    eq(rows(env).filter((r) => r.external_ref === '103' && r.external_role === 'income').length, 1, 'uma venda');
    eq(rows(env).filter((r) => r.external_ref === '103' && r.external_role === 'fee').length, 1, 'uma taxa');
  }],
  ['estorno: detalhe consultado, linha própria; liga se já lançado, senão fila (CA5)', async () => {
    const env = setup();
    const refunded = sale(103, '2026-05-10', 100, 0, { transaction_amount_refunded: 100, status: 'refunded' });
    env.source.items = [refunded];
    env.source.details['103'] = { ...refunded, refunds: [{ id: 9, amount: 100, date_created: '2026-05-12T10:00:00.000-03:00' }] };
    await runImport(env);
    const line = env.statements.lines.find((l) => l.line_key === 'mercadopago:103:refund:9')!;
    eq([line.amount, line.line_date, line.operation_type, line.payment_ref, line.resolution].join('|'), '-100|2026-05-12|refund|103|pending');
  }],
  ['o que foi criado antes e liberado ou alterado depois do período entra pela data certa', async () => {
    const env = setup();
    env.source.items = [sale(200, '2026-05-30', 10, 0, { date_last_updated: '2026-07-02T10:00:00.000-03:00' })];
    await runImport(env, '2026-05-01', '2026-05-31');
    eq(env.statements.lines.map((l) => l.line_date).join(), '2026-05-30');
    eq(env.source.searches.at(-1)!.end, '2026-12-29', 'a última janela vai até hoje');
  }],
  ['falha no meio: a execução fica retomável e a retomada não perde nem repete (CA8)', async () => {
    const env = setup();
    env.source.pageSize = 2;
    env.source.failAtOffset = { offset: 2, error: new ProviderRateLimitError('Limite atingido.') };
    let run = await runImport(env);
    eq(run.status, 'failed');
    eq(run.last_error, 'Limite atingido.');
    run = await drive(env, await step(env, run.id));
    eq(run.status, 'completed');
    eq(env.statements.lines.length, 5);
    eq(run.counts.created, 5);
  }],
  ['erro ao resolver uma linha não derruba a importação e não mostra textos dela (CA9)', async () => {
    const env = setup();
    env.statements.failResolveFor = 'mercadopago:103';
    const run = await runImport(env);
    eq(run.status, 'completed');
    eq(run.counts.failed, 1);
    eq(run.errors[0]!.ref, '103');
    assert(!JSON.stringify(run).includes('Venda de Exemplo') && !JSON.stringify(run).includes('Cliente'), 'sem textos');
  }],
  ['recusas claras ao iniciar: chave, conta de outra empresa, provedor, período (CA8)', async () => {
    const env = setup();
    env.source.error = new ProviderAuthError('O Mercado Pago recusou o access token.');
    assert((await rejects(() => start(env))).message.includes('recusou'), 'chave');
    env.source.error = null;
    await rejects(() => start(env, undefined, undefined, 'acc-outra'));
    await rejects(() => start(env, undefined, undefined, ACC, { ...connection, provider: 'asaas' }));
    await rejects(() => start(env, '2025-11-01', '2026-01-31'));
    eq(env.runs.runs.length, 0, 'nenhuma execução criada');
  }],
  ['somas em centavos conferem com o extrato', async () => {
    const env = setup();
    await runImport(env);
    const out = cents(env.statements.lines.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0));
    eq(out, -173.24);
  }],
];

export const runMercadoPagoRunnerTests = (): Promise<TestCaseResult[]> => runCases(cases);
