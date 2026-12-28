import { assert, assertEqual, assertRejects, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { ProviderAuthError, ProviderRequestError } from '../integrations/history/providerClients.ts';
import { openSicoobCredentials, sealSicoobCredentials } from '../integrations/sicoob/sicoobCredentials.ts';
import { startSicoobRun, stepSicoobRun, type SicoobDeps, type SicoobSource } from '../integrations/sicoob/sicoobRunner.ts';
import type { IntegrationConnectionRow } from '../integrations/webhooks/webhookCore.ts';
import { MemoryRunStore } from './helpers/memoryRuns.ts';
import { MemoryStatementStore } from './helpers/memoryStatement.ts';
import { MemoryTransactionStore } from './helpers/memoryStore.ts';

const eq = <T>(actual: T, expected: T) => assertEqual(actual, expected, 'valor inesperado');
const T = 'tenant-1';
const NOW = new Date('2026-12-27T15:00:00Z');

const connection = {
  id: 'conn-s', tenant_id: T, provider: 'sicoob', company_id: 'comp-1', account_id: 'acc-s',
} as unknown as IntegrationConnectionRow;

const entry = (id: string, date: string, over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ transactionId: id, tipo: 'DEBITO', valor: '10.50', data: `${date}T10:00`, descricao: 'PIX EMITIDO', ...over });

interface Bank {
  /** "2026-12" → movimentações; ausente = mês sem extrato */
  months: Record<string, Array<Record<string, unknown>>>;
  calls: string[];
  failMonth?: string;
  authFails?: boolean;
  balance: number;
}

function setup(bank: Partial<Bank> = {}, openingDate: string | null = null) {
  const state: Bank = { months: {}, calls: [], balance: 1234.56, ...bank };
  const runs = new MemoryRunStore();
  const statements = new MemoryStatementStore(new MemoryTransactionStore());
  statements.accounts.set('acc-s', { id: 'acc-s', company_id: 'comp-1', opening_balance_date: openingDate });
  const source: SicoobSource = {
    balance: async () => {
      state.calls.push('saldo');
      if (state.authFails) throw new ProviderAuthError('O banco recusou o acesso.');
      return { balance: state.balance };
    },
    statement: async ({ year, month, startDay, endDay }) => {
      const key = `${year}-${String(month).padStart(2, '0')}`;
      state.calls.push(`${key}:${startDay}-${endDay}`);
      if (state.failMonth === key) throw new ProviderRequestError('O banco não respondeu.', true);
      const entries = state.months[key];
      return entries ? { available: true, entries } : { available: false };
    },
  };
  const audits: string[] = [];
  const deps: SicoobDeps = {
    runs,
    statements,
    createSicoobSource: () => source,
    audit: async (_t, action) => { audits.push(action); },
    now: () => NOW,
    hash: (text) => `sha:${text}`,
  };
  return { deps, runs, statements, state, audits };
}

type Ctx = ReturnType<typeof setup>;

async function importAll(ctx: Ctx, start: string, end: string) {
  let run = await startSicoobRun(ctx.deps, { tenantId: T, connection, accountId: 'acc-s', start, end });
  for (let i = 0; run.status === 'running' && i < 20; i += 1) run = await stepSicoobRun(ctx.deps, { tenantId: T, runId: run.id, connection });
  return run;
}

const two = {
  '2026-11': [entry('a', '2026-11-05'), entry('b', '2026-11-30', { tipo: 'CREDITO', valor: '99.99' })],
  '2026-12': [entry('c', '2026-12-10'), entry('d', '2026-12-20')],
};

const cases: TestCase[] = [
  ['Sicoob: um mês por passo, linhas na fila e nada lançado (010 CA2)', async () => {
    const ctx = setup({ months: two });
    let run = await startSicoobRun(ctx.deps, { tenantId: T, connection, accountId: 'acc-s', start: '2026-11-01', end: '2026-12-27' });
    eq(run.provider, 'sicoob');
    eq(run.kind, 'statement');
    eq(run.window_total, 2);
    eq(ctx.statements.lines.length, 0);
    run = await stepSicoobRun(ctx.deps, { tenantId: T, runId: run.id, connection });
    eq(run.status, 'running');
    eq(ctx.statements.lines.length, 2);
    eq(ctx.statements.imports[0]!.source_balance, undefined);
    run = await stepSicoobRun(ctx.deps, { tenantId: T, runId: run.id, connection });
    eq(run.status, 'completed');
    eq(run.counts.created, 4);
    eq(ctx.statements.imports[0]!.total_lines, 4);
    assert(ctx.statements.lines.every((l) => l.resolution === 'pending'), 'tudo na fila');
    eq(ctx.statements.tx.rows.length, 0);
    eq(ctx.statements.lines[0]!.line_key, 'sicoob:a');
    eq(ctx.statements.lines[1]!.amount, 99.99);
    eq(ctx.state.calls.filter((c) => c !== 'saldo').join(' '), '2026-11:1-30 2026-12:1-27');
    eq(ctx.audits.join(), 'integration.history_imported');
  }],
  ['Sicoob: reimportar e período sobreposto não repetem nada (010 CA4)', async () => {
    const ctx = setup({ months: two });
    await importAll(ctx, '2026-11-01', '2026-12-27');
    const again = await importAll(ctx, '2026-11-01', '2026-12-27');
    eq(again.counts.created, 0);
    eq(again.counts.ignored, 4);
    const overlap = await importAll(ctx, '2026-12-01', '2026-12-27');
    eq(overlap.counts.created, 0);
    eq(overlap.counts.ignored, 2);
    eq(ctx.statements.lines.length, 4);
    eq(ctx.statements.imports[1]!.status, 'completed');
  }],
  ['Sicoob: repetição dentro da mesma resposta entra uma vez; passo repetido não muda as contagens', async () => {
    const ctx = setup({ months: { '2026-12': [entry('c', '2026-12-10'), entry('c', '2026-12-10')] } });
    const started = await startSicoobRun(ctx.deps, { tenantId: T, connection, accountId: 'acc-s', start: '2026-12-01', end: '2026-12-27' });
    const original = ctx.runs.update.bind(ctx.runs);
    let fail = true;
    ctx.runs.update = async (tenantId, id, patch) => {
      if (fail && patch.cursor) { fail = false; throw new Error('queda no meio do passo'); }
      return original(tenantId, id, patch);
    };
    await assertRejects(() => stepSicoobRun(ctx.deps, { tenantId: T, runId: started.id, connection }), /queda/, 'passo interrompido');
    const run = await stepSicoobRun(ctx.deps, { tenantId: T, runId: started.id, connection });
    eq(ctx.statements.lines.length, 1);
    eq(run.counts.created, 1);
    eq(run.counts.ignored, 0);
  }],
  ['Sicoob: falha num mês guarda o que entrou e retoma do mesmo ponto (010 CA5)', async () => {
    const ctx = setup({ months: two, failMonth: '2026-12' });
    let run = await importAll(ctx, '2026-11-01', '2026-12-27');
    eq(run.status, 'failed');
    eq(run.window_index, 1);
    eq(run.last_error, 'O banco não respondeu.');
    eq(ctx.statements.lines.length, 2);
    ctx.state.failMonth = undefined;
    run = await stepSicoobRun(ctx.deps, { tenantId: T, runId: run.id, connection });
    eq(run.status, 'completed');
    eq(ctx.statements.lines.length, 4);
    eq(run.counts.created, 4);
  }],
  ['Sicoob: antes da data de início não entra (010 CA2)', async () => {
    const ctx = setup({ months: two }, '2026-11-30');
    const run = await importAll(ctx, '2026-11-01', '2026-12-27');
    eq(run.counts.created, 3);
    eq(run.counts.marked_apart, 1);
    assert(!ctx.statements.lines.some((l) => l.line_key === 'sicoob:a'), 'a linha anterior ao saldo inicial fica fora');
  }],
  ['Sicoob: mês sem extrato no banco vira aviso e a importação continua', async () => {
    const ctx = setup({ months: { '2026-12': two['2026-12'] } });
    const run = await importAll(ctx, '2026-10-01', '2026-12-27');
    eq(run.status, 'completed');
    eq(run.counts.created, 2);
    eq(run.errors.map((e) => e.ref).join(), '10/2026,11/2026');
  }],
  ['Sicoob: o saldo do banco só é gravado quando o período chega a hoje (010 CA2)', async () => {
    const past = setup({ months: two });
    await importAll(past, '2026-11-01', '2026-11-30');
    eq(past.statements.imports[0]!.source_balance, undefined);
    const now = setup({ months: two });
    await importAll(now, '2026-12-01', '2026-12-27');
    eq(now.statements.imports[0]!.source_balance, 1234.56);
    eq(now.statements.imports[0]!.source_balance_date, '2026-12-27');
  }],
  ['Sicoob: acesso recusado não cria execução; conta diferente da conexão e período ruim são recusados', async () => {
    const ctx = setup({ authFails: true });
    const start = (over: { accountId?: string; start?: string; end?: string } = {}) =>
      startSicoobRun(ctx.deps, { tenantId: T, connection, accountId: 'acc-s', start: '2026-12-01', end: '2026-12-27', ...over });
    await assertRejects(start, /recusou o acesso/, 'acesso');
    await assertRejects(() => start({ accountId: 'outra' }), /conta desta conexão/, 'conta');
    await assertRejects(() => start({ start: '2025-01-01' }), /12 meses/, 'período');
    eq(ctx.runs.runs.length, 0);
    eq(ctx.statements.imports.length, 0);
  }],
  ['Sicoob: uma importação por conexão de cada vez', async () => {
    const ctx = setup({ months: two });
    await startSicoobRun(ctx.deps, { tenantId: T, connection, accountId: 'acc-s', start: '2026-11-01', end: '2026-12-27' });
    await assertRejects(() => importAll(ctx, '2026-12-01', '2026-12-27'), /em andamento/, 'segunda execução');
  }],
  ['Sicoob: a credencial fica cifrada e presa ao titular (010 CA9)', () => {
    const key = Buffer.alloc(32, 7);
    const credentials = { clientId: 'cliente-ficticio', accountNumber: '123456', certPem: 'CERT', keyPem: 'CHAVE' };
    const sealed = sealSicoobCredentials(credentials, T, key);
    assert(!sealed.includes('CHAVE') && !sealed.includes('cliente-ficticio'), 'nada em texto puro');
    eq(JSON.stringify(openSicoobCredentials({ tenant_id: T, credentials_encrypted: sealed }, key)), JSON.stringify(credentials));
    let failed = false;
    try { openSicoobCredentials({ tenant_id: 'outro', credentials_encrypted: sealed }, key); } catch { failed = true; }
    assert(failed, 'outro titular não abre');
    eq(openSicoobCredentials({ tenant_id: T, credentials_encrypted: null }, key), null);
  }],
];

export const runSicoobRunnerTests = (): Promise<TestCaseResult[]> => runCases(cases);
