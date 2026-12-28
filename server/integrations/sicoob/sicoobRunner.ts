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
import { ProviderError } from '../history/providerClients.ts';
import type { NewStatementLine, StatementStore } from '../history/statementRunner.ts';
import { toISODateBR } from '../webhooks/utils.ts';
import type { IntegrationConnectionRow } from '../webhooks/webhookCore.ts';
import type { SicoobBalance, SicoobStatement } from './sicoobClient.ts';
import { mapSicoobEntry, type SicoobLine } from './sicoobMapper.ts';

/**
 * Importação do extrato do Sicoob (spec 010): um passo por mês.
 * Só grava linhas na camada de extrato. **Nada é lançado pelo servidor**: as linhas entram na fila e as
 * regras do titular são aplicadas no navegador quando a execução termina.
 */

export interface SicoobSource {
  balance(): Promise<SicoobBalance>;
  statement(params: { year: number; month: number; startDay: number; endDay: number }): Promise<SicoobStatement>;
}

export interface SicoobStatementStore extends Pick<StatementStore, 'getAccount' | 'createImport' | 'updateImport' | 'findLines'> {
  /** Tudo ou nada */
  insertLines(tenantId: string, lines: NewStatementLine[]): Promise<void>;
}

export interface SicoobDeps extends Pick<HistoryDeps, 'runs' | 'audit' | 'now'> {
  statements: SicoobStatementStore;
  /** Falha com `HistoryRunError` quando a conexão não tem certificado */
  createSicoobSource(connection: IntegrationConnectionRow): SicoobSource;
  hash(text: string): string;
}

/** Máximo de chaves por consulta (vão no endereço) */
const LOOKUP_CHUNK = 100;
const formatBR = (iso: string) => iso.split('-').reverse().join('/');
const lineKeyOf = (line: SicoobLine) => `sicoob:${line.id}`;

const importFor = (deps: SicoobDeps, run: RunRecord): Promise<string> =>
  deps.statements.createImport(run.tenant_id, {
    company_id: run.company_id,
    account_id: run.account_id,
    file_name: `Sicoob ${formatBR(run.period_start)} a ${formatBR(run.period_end)}`,
    file_sha256: deps.hash(`sicoob-run:${run.id}`),
    period_start: run.period_start,
    period_end: run.period_end,
  });

export async function startSicoobRun(
  deps: SicoobDeps,
  params: { tenantId: string; connection: IntegrationConnectionRow; accountId: string; start: string; end: string }
): Promise<PublicRun> {
  const { tenantId, connection } = params;
  if (connection.provider !== 'sicoob') throw new HistoryRunError('Conexão do Sicoob não encontrada.', 400);
  // O extrato é de uma conta só: a da conexão
  if (!connection.account_id || !connection.company_id || (params.accountId && params.accountId !== connection.account_id)) {
    throw new HistoryRunError('A importação do Sicoob vai para a conta desta conexão.', 400);
  }
  const period = validateHistoryPeriod({ start: params.start, end: params.end, today: toISODateBR(undefined, deps.now()) });
  if (!period.ok) throw new HistoryRunError(period.message, 400);
  const account = await deps.statements.getAccount(tenantId, connection.account_id);
  if (!account || account.company_id !== connection.company_id) {
    throw new HistoryRunError('A conta desta conexão não existe mais.', 400);
  }
  const active = await deps.runs.findRunning(tenantId, connection.id);
  if (active) throw new HistoryRunError(runningMessage(active.kind), 409, toPublicRun(active));

  // Confere o acesso antes de criar a execução
  try {
    await deps.createSicoobSource(connection).balance();
  } catch (err) {
    if (err instanceof ProviderError) throw new HistoryRunError(err.message, err.resumable ? 502 : 400);
    throw err;
  }

  let run = await deps.runs.create({
    tenant_id: tenantId,
    connection_id: connection.id,
    provider: 'sicoob',
    company_id: connection.company_id,
    account_id: connection.account_id,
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

export async function stepSicoobRun(
  deps: SicoobDeps,
  params: { tenantId: string; runId: string; connection: IntegrationConnectionRow }
): Promise<PublicRun> {
  const { tenantId } = params;
  let run = await deps.runs.get(tenantId, params.runId);
  if (!run || run.connection_id !== params.connection.id || run.provider !== 'sicoob') throw new HistoryRunError('Importação não encontrada.', 404);
  if (run.status === 'completed' || run.status === 'canceled') return toPublicRun(run);
  run = await resumeRun(deps, run);

  const windows = buildMonthlyWindows(run.period_start, run.period_end);
  const window = windows[run.cursor.window];
  if (!window) return toPublicRun(await finishRun(deps, run));

  const account = await deps.statements.getAccount(tenantId, run.account_id);
  if (!account) throw new HistoryRunError('A conta de destino desta importação não existe mais.', 409);
  if (!run.import_id) run = await deps.runs.update(tenantId, run.id, { import_id: await importFor(deps, run) });
  const importId = run.import_id!;
  const source = deps.createSicoobSource(params.connection);
  const today = toISODateBR(undefined, deps.now());

  try {
    const [year, month, startDay] = window.start.split('-').map(Number) as [number, number, number];
    const statement = await source.statement({ year, month, startDay, endDay: Number(window.end.slice(8)) });

    const errors = [...run.errors];
    const counts = { created: 0, ignored: 0, marked_apart: 0 };
    const lines: SicoobLine[] = [];
    if (!statement.available) {
      errors.push({ ref: `${window.start.slice(5, 7)}/${window.start.slice(0, 4)}`, message: 'O banco não tem extrato disponível para este mês.' });
    } else {
      const seen = new Set<string>();
      for (const entry of statement.entries) {
        const line = mapSicoobEntry(entry, today);
        // Antes da data de início o saldo inicial já resume tudo (spec 003)
        if (!line || line.amount === 0 || (account.opening_balance_date && line.date < account.opening_balance_date)) {
          counts.marked_apart += 1;
        } else if (!seen.has(line.id)) {
          seen.add(line.id);
          lines.push(line);
        }
      }
    }

    const existing = new Map<string, string>();
    for (let i = 0; i < lines.length; i += LOOKUP_CHUNK) {
      const found = await deps.statements.findLines(tenantId, account.id, lines.slice(i, i + LOOKUP_CHUNK).map(lineKeyOf));
      for (const line of found) existing.set(line.line_key, line.import_id);
    }
    const fresh = lines.filter((line) => !existing.has(lineKeyOf(line)));
    // Linhas já gravadas por esta mesma execução (passo repetido) contam como novas; de outra, como já importadas
    const mine = lines.filter((line) => existing.get(lineKeyOf(line)) === importId).length;
    counts.created = fresh.length + mine;
    counts.ignored = lines.length - counts.created;
    if (fresh.length > 0) {
      await deps.statements.insertLines(
        tenantId,
        fresh.map((line, i) => ({
          import_id: importId,
          account_id: account.id,
          line_index: run!.cursor.window * 1_000_000 + mine + i,
          line_date: line.date,
          amount: line.amount,
          description: line.description,
          line_key: lineKeyOf(line),
          operation_type: line.operationType,
          counterparty_name: line.counterparty,
          source_type: line.sourceType,
          payment_ref: null,
        }))
      );
    }

    const total = run.count_created + counts.created;
    const cursor = { ...run.cursor, window: run.cursor.window + 1 };
    const last = cursor.window >= windows.length;
    // O saldo do banco é o de agora: só vale quando o período chega até hoje
    const balance = last && run.period_end >= today ? (await source.balance()).balance : null;
    await deps.statements.updateImport(tenantId, importId, {
      total_lines: total,
      status: total > 0 ? 'reconciling' : 'completed',
      ...(balance !== null ? { source_balance: balance, source_balance_date: today } : {}),
    });

    run = await deps.runs.update(tenantId, run.id, {
      cursor,
      count_created: total,
      count_ignored: run.count_ignored + counts.ignored,
      count_marked_apart: run.count_marked_apart + counts.marked_apart,
      errors,
    });
    if (last) run = await finishRun(deps, run);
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
