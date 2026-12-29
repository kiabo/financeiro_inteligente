import { CheckCircle2, Download, Loader2, RotateCw, XCircle } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog';
import { Input, Label } from '../../../components/ui/input';
import type { FinancialAccount } from '../../core/types';
import { formatCurrencyBRL } from '../../../lib/utils';
import {
  cancelHistoryImport,
  fetchFileImportsInPeriod,
  fetchImportLines,
  fetchLatestHistoryImport,
  startHistoryImport,
  stepHistoryImport,
} from '../integrationsApi';
import { presetPeriod, validateHistoryPeriod } from '../historyPeriod';
import { summarizeByMonth, type MonthSummary } from '../sicoob';
import { PROVIDER_LABELS, type BankStatementImport, type HistoryImportKind, type HistoryImportRun, type IntegrationConnection } from '../types';
import { NativeSelect, Notice } from './moduleUi';
import { UndoImportDialog } from './UndoImportDialog';

interface HistoryImportModalProps {
  connection: IntegrationConnection | null;
  kind: HistoryImportKind;
  /** Só nas movimentações: aplica as regras do titular às linhas que sobraram */
  applyRules?: (run: HistoryImportRun) => Promise<{ byRule: number; ruleFailures: number }>;
  /** Contas da empresa da conexão (os lançamentos herdam a empresa) */
  accounts: FinancialAccount[];
  onClose: () => void;
  /** Chamado ao terminar (ou fechar com progresso) para recarregar eventos e lançamentos */
  onFinished: () => void;
}

/** Data de hoje no fuso de São Paulo (mesma regra do servidor). */
const todayISO = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const presetRange = (months: number): { start: string; end: string } => presetPeriod(months, todayISO());

const PRESETS = [3, 6, 12] as const;
const formatBR = (iso: string) => iso.split('-').reverse().join('/');

const COUNTERS: Array<{ key: keyof HistoryImportRun['counts']; label: string }> = [
  { key: 'created', label: 'Importados' },
  { key: 'updated', label: 'Atualizados' },
  { key: 'ignored', label: 'Ignorados' },
  { key: 'marked_apart', label: 'Cancelados/estornados' },
  { key: 'failed', label: 'Erros' },
];

/** Resumo do extrato; "a classificar" é o que entrou e não foi resolvido sozinho. */
const statementSummary = (run: HistoryImportRun, byRule: number, ignoredLabel: boolean): Array<{ label: string; value: number }> => [
  { label: 'Linhas novas', value: run.counts.created },
  { label: 'Resolvidas sozinhas', value: run.counts.updated + byRule },
  { label: 'A classificar', value: Math.max(0, run.counts.created - run.counts.updated - byRule) },
  { label: 'Já importadas', value: run.counts.ignored },
  { label: ignoredLabel ? 'Ignoradas (antes do início da conta)' : 'Fora do período da conta', value: run.counts.marked_apart },
  { label: 'Erros', value: run.counts.failed },
];

export const HistoryImportModal: React.FC<HistoryImportModalProps> = ({ connection, kind, applyRules, accounts, onClose, onFinished }) => {
  const statement = kind === 'statement';
  const initial = useMemo(() => presetRange(3), []);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [accountId, setAccountId] = useState('');
  const [run, setRun] = useState<HistoryImportRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const [rules, setRules] = useState<{ byRule: number; ruleFailures: number } | null>(null);
  const [rulesFailed, setRulesFailed] = useState(false);
  const [fileImports, setFileImports] = useState<Array<{ import: BankStatementImport; lines: number }>>([]);
  const [fileCheck, setFileCheck] = useState(0);
  const [undoTarget, setUndoTarget] = useState<BankStatementImport | null>(null);
  const [months, setMonths] = useState<MonthSummary[]>([]);
  const stopRef = useRef(false);
  const touchedRef = useRef(false);

  const provider =
    connection?.provider === 'asaas' || connection?.provider === 'mercadopago' || connection?.provider === 'sicoob' ? connection.provider : null;
  const sicoob = provider === 'sicoob';
  // O extrato do Mercado Pago vem da consulta de pagamentos, que não traz tudo nem o saldo (spec 011)
  const mercadoPagoStatement = statement && provider === 'mercadopago';
  // O extrato do Sicoob é de uma conta só: a da conexão
  const fixedAccount = sicoob ? (connection?.account_id ?? '') : '';
  const providerName = connection ? PROVIDER_LABELS[connection.provider] : 'provedor';

  // Ao abrir: limpa e procura uma execução em andamento ou interrompida para oferecer "Retomar"
  useEffect(() => {
    if (!connection) return;
    stopRef.current = false;
    touchedRef.current = false;
    const fresh = presetRange(3);
    setStart(fresh.start);
    setEnd(fresh.end);
    setAccountId(connection.provider === 'sicoob' ? (connection.account_id ?? '') : '');
    setRun(null);
    setFileImports([]);
    setUndoTarget(null);
    setMonths([]);
    setError(null);
    setWorking(false);
    setRules(null);
    setRulesFailed(false);
    let cancelled = false;
    setLoadingLatest(true);
    fetchLatestHistoryImport(connection.id, kind)
      .then((latest) => {
        if (!cancelled && latest && (latest.status === 'running' || latest.status === 'failed')) setRun(latest);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoadingLatest(false));
    return () => {
      cancelled = true;
      stopRef.current = true;
    };
  }, [connection, kind]);

  const periodCheck = useMemo(
    () => (provider ? validateHistoryPeriod({ start, end, today: todayISO(), provider }) : null),
    [provider, start, end]
  );
  const periodError = periodCheck && !periodCheck.ok ? periodCheck.message : null;

  // Antes de gravar: há linhas de arquivo na mesma conta e período?
  const fileCheckAccount = fixedAccount || (mercadoPagoStatement ? accountId : '');
  useEffect(() => {
    setFileImports([]);
    if (!fileCheckAccount || run || periodError) return;
    let cancelled = false;
    fetchFileImportsInPeriod(fileCheckAccount, start, end)
      .then((found) => !cancelled && setFileImports(found))
      .catch(() => !cancelled && setError('Não foi possível conferir se já há extrato de arquivo neste período.'));
    return () => {
      cancelled = true;
    };
  }, [fileCheckAccount, start, end, run, periodError, fileCheck]);

  // Ao terminar: totais por mês, para conferir com o aplicativo do banco
  const completedImport = (sicoob || mercadoPagoStatement) && run?.status === 'completed' ? run.import_id : null;
  useEffect(() => {
    setMonths([]);
    if (!completedImport) return;
    let cancelled = false;
    fetchImportLines(completedImport)
      .then((lines) => !cancelled && setMonths(summarizeByMonth(lines)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [completedImport]);

  /** Processa lotes até concluir, falhar, cancelar ou o modal ser fechado. */
  const drive = useCallback(
    async (initialRun: HistoryImportRun) => {
      setWorking(true);
      setError(null);
      let current = initialRun;
      try {
        while (!stopRef.current) {
          current = await stepHistoryImport(current.id);
          touchedRef.current = true;
          setRun(current);
          if (current.status !== 'running') break;
        }
        if (current.status === 'completed') {
          if (applyRules) {
            // O extrato já está gravado: falha nas regras não é falha de importação
            await applyRules(current)
              .then(setRules)
              .catch(() => setRulesFailed(true));
          }
          onFinished();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Falha ao processar a importação. Use "Retomar" para continuar.');
      } finally {
        setWorking(false);
      }
    },
    [onFinished, applyRules]
  );

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection) return;
    setError(null);
    if (!accountId) {
      setError('Escolha a conta de destino da importação.');
      return;
    }
    if (periodError) {
      setError(periodError);
      return;
    }
    setWorking(true);
    try {
      const started = await startHistoryImport(connection.id, { period_start: start, period_end: end, account_id: accountId, kind });
      stopRef.current = false;
      touchedRef.current = true;
      setRun(started);
      await drive(started);
    } catch (err) {
      setWorking(false);
      setError(err instanceof Error ? err.message : 'Não foi possível iniciar a importação.');
    }
  };

  const handleResume = async () => {
    if (!run) return;
    stopRef.current = false;
    await drive(run);
  };

  const handleCancel = async () => {
    if (!run) return;
    stopRef.current = true;
    try {
      setRun(await cancelHistoryImport(run.id));
      onFinished();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível cancelar.');
    }
  };

  const handleClose = () => {
    stopRef.current = true;
    if (touchedRef.current) onFinished();
    onClose();
  };

  const active = run && (run.status === 'running' || run.status === 'failed');
  const finished = run && (run.status === 'completed' || run.status === 'canceled');
  const progressPct = run ? Math.min(100, Math.round(((run.status === 'completed' ? run.window_total : run.window_index) / Math.max(1, run.window_total)) * 100)) : 0;

  return (
    <Dialog open={connection !== null} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {statement ? 'Importar movimentações' : 'Importar histórico'} — {connection?.label}
          </DialogTitle>
          <DialogDescription>
            {mercadoPagoStatement
              ? 'Busca no Mercado Pago os pagamentos do período: cada movimentação do saldo vira uma linha na Conciliação Bancária. Vendas e taxas são resolvidas sozinhas; compras, Pix e transferências ficam para você classificar. Importar o mesmo período de novo não duplica.'
              : sicoob
              ? `Busca no ${providerName} o extrato da conta no período: cada movimentação vira uma linha na Conciliação Bancária. As suas regras são aplicadas e o resto fica para você classificar. Importar o mesmo período de novo não duplica.`
              : statement
              ? `Busca no ${providerName} o extrato da conta no período: cada movimentação vira uma linha na Conciliação Bancária. Recebimentos de cobranças, taxas e antecipações são resolvidos sozinhos; o resto fica para você classificar. Importar o mesmo período de novo não duplica.`
              : `Busca no ${providerName} as cobranças criadas no período e cria os lançamentos. Importar o mesmo período de novo não duplica lançamentos.`}{' '}
            O sistema apenas lê dados do {providerName}; nada é alterado lá.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 space-y-4">
          {error && <Notice tone="error">{error}</Notice>}
          {loadingLatest && !run && <p className="text-[12px] text-[#72787D]">Verificando importações anteriores…</p>}

          {!run && (
            <form onSubmit={(e) => void handleStart(e)} className="space-y-4">
              <div className="space-y-1.5">
                <Label>Período</Label>
                <div className="flex flex-wrap gap-2">
                  {PRESETS.map((months) => (
                    <Button
                      key={months}
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={working}
                      onClick={() => {
                        const r = presetRange(months);
                        setStart(r.start);
                        setEnd(r.end);
                      }}
                    >
                      Últimos {months} meses
                    </Button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="hist-start">De</Label>
                    <Input id="hist-start" type="date" required value={start} onChange={(e) => setStart(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="hist-end">Até</Label>
                    <Input id="hist-end" type="date" required value={end} onChange={(e) => setEnd(e.target.value)} />
                  </div>
                </div>
                {periodError ? (
                  <p className="text-[12px] text-[#991B1B] dark:text-[#FCA5A5]">{periodError}</p>
                ) : (
                  <p className="text-[11px] text-[#72787D]">
                    {statement ? 'Movimentações do período' : 'Cobranças criadas no período'}, no máximo 12 meses por importação.
                    {sicoob ? ' O banco guarda um histórico limitado; meses sem extrato aparecem como aviso.' : ''}
                    {mercadoPagoStatement ? ' O Mercado Pago pode não informar algum movimento (já visto: Pix pago por QR code): compare o saldo com o do aplicativo. Se faltar algo, importe o mesmo período de novo (não duplica) ou lance à mão.' : ''}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="hist-account">{statement ? 'Conta do extrato *' : 'Conta de destino *'}</Label>
                <NativeSelect
                  id="hist-account"
                  required
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  placeholder="Selecione a conta"
                  disabled={sicoob}
                  options={accounts.filter((a) => !sicoob || a.id === fixedAccount).map((a) => ({ value: a.id, label: a.name }))}
                />
                <p className="text-[11px] text-[#72787D]">
                  {sicoob
                    ? 'É a conta desta conexão. Linhas anteriores à data de início dela ficam de fora.'
                    : statement
                    ? `Escolha a conta que representa o saldo do ${providerName}. Linhas anteriores à data de início dela ficam de fora.`
                    : 'Os lançamentos importados entram nesta conta, mesmo que seja diferente da conta de recebimento configurada na conexão.'}
                </p>
              </div>

              {fileImports.length > 0 && (
                <Notice tone="warning">
                  <p>
                    Esta conta já tem linhas vindas de arquivo neste período. Se importar do banco, as mesmas movimentações aparecem duas
                    vezes. Desfaça a importação do arquivo antes.
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    {fileImports.map((f) => (
                      <li key={f.import.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 truncate">
                          {f.import.file_name} — {f.lines} linha(s) no período
                        </span>
                        <Button type="button" size="sm" variant="outline" onClick={() => setUndoTarget(f.import)}>
                          Desfazer
                        </Button>
                      </li>
                    ))}
                  </ul>
                </Notice>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="ghost" onClick={handleClose}>
                  Fechar
                </Button>
                <Button type="submit" disabled={working || !accountId || Boolean(periodError)}>
                  {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {statement ? 'Importar movimentações' : 'Importar histórico'}
                </Button>
              </div>
            </form>
          )}

          {run && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px] text-[#42484C] dark:text-[#9DB0C2]">
                  <span>
                    {formatBR(run.period_start)} a {formatBR(run.period_end)}
                  </span>
                  <span>
                    {run.status === 'completed'
                      ? 'Concluída'
                      : run.status === 'canceled'
                        ? 'Cancelada'
                        : run.status === 'failed'
                          ? 'Interrompida'
                          : run.phase === 'customers'
                            ? 'Preparando a lista de clientes…'
                            : `Mês ${Math.min(run.window_index + 1, run.window_total)} de ${run.window_total}`}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E2F3F]" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full rounded-full bg-[#0F374A] transition-all dark:bg-[#68DBA9]" style={{ width: `${progressPct}%` }} />
                </div>
              </div>

              <div className={`grid grid-cols-2 gap-2 ${statement ? 'sm:grid-cols-3' : 'sm:grid-cols-5'}`}>
                {(statement ? statementSummary(run, rules?.byRule ?? 0, mercadoPagoStatement) : COUNTERS.map((c) => ({ label: c.label, value: run.counts[c.key] }))).map((c) => (
                  <div key={c.label} className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-2 dark:border-[#1E2F3F]">
                    <p className="text-[18px] font-semibold tabular-nums">{c.value}</p>
                    <p className="text-[11px] leading-4 text-[#72787D]">{c.label}</p>
                  </div>
                ))}
              </div>

              {months.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[12px] font-semibold">
                    Por mês, para conferir com o aplicativo {mercadoPagoStatement ? 'do Mercado Pago' : 'do banco'}
                  </p>
                  <ul className="space-y-0.5 text-[12px] tabular-nums text-[#42484C] dark:text-[#9DB0C2]">
                    {months.map((m) => (
                      <li key={m.month}>
                        {m.month.split('-').reverse().join('/')}: {m.lines} linha(s) · entradas {formatCurrencyBRL(m.incoming)} · saídas{' '}
                        {formatCurrencyBRL(m.outgoing)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {run.status === 'failed' && run.last_error && <Notice tone="error">{run.last_error}</Notice>}
              {run.status === 'completed' && (
                <Notice tone="success">
                  <span className="inline-flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" />
                    {statement
                      ? 'Importação concluída. Classifique o que sobrou e confira o saldo na Conciliação Bancária.'
                      : 'Importação concluída. Os lançamentos já estão disponíveis; cancelados e estornados aparecem marcados e não alteram o saldo.'}
                  </span>
                </Notice>
              )}
              {(rulesFailed || (rules?.ruleFailures ?? 0) > 0) && (
                <Notice tone="info">
                  {rulesFailed
                    ? 'As suas regras não puderam ser aplicadas desta vez; as linhas continuam a classificar.'
                    : `${rules!.ruleFailures} linha(s) com regra que não pôde ser aplicada; continuam a classificar.`}
                </Notice>
              )}
              {run.status === 'canceled' && (
                <Notice tone="info">
                  <span className="inline-flex items-center gap-2">
                    <XCircle className="h-4 w-4" />
                    Importação cancelada. O que já foi importado foi mantido.
                  </span>
                </Notice>
              )}
              {run.errors.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[12px] font-semibold">
                    {sicoob
                      ? 'Avisos'
                      : statement
                        ? 'Movimentações com erro (ficam a classificar)'
                        : 'Pagamentos com erro (reimportar tenta de novo só o que faltou)'}
                  </p>
                  <ul className="max-h-28 space-y-0.5 overflow-y-auto text-[11px] text-[#72787D]">
                    {run.errors.slice(0, 10).map((er) => (
                      <li key={`${er.ref}-${er.message}`}>
                        <span className="font-mono">{er.ref}</span> — {er.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                {active && working && (
                  <Button variant="outline" onClick={() => void handleCancel()}>
                    Cancelar importação
                  </Button>
                )}
                {active && !working && (
                  <>
                    <Button variant="outline" onClick={() => void handleCancel()}>
                      Cancelar importação
                    </Button>
                    <Button onClick={() => void handleResume()}>
                      <RotateCw className="h-4 w-4" />
                      Retomar
                    </Button>
                  </>
                )}
                {finished && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setRun(null);
                      setRules(null);
                      setRulesFailed(false);
                    }}
                  >
                    Nova importação
                  </Button>
                )}
                <Button variant={finished ? 'default' : 'ghost'} onClick={handleClose}>
                  Fechar
                </Button>
              </div>
            </div>
          )}
        </div>
        <UndoImportDialog
          target={undoTarget}
          onClose={() => setUndoTarget(null)}
          onDone={() => {
            setUndoTarget(null);
            touchedRef.current = true;
            setFileCheck((n) => n + 1);
          }}
        />
      </DialogContent>
    </Dialog>
  );
};
