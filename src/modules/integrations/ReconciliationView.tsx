import { ArrowLeftRight, CheckCircle2, FileUp, Plus, RefreshCw, XCircle } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { Input, Label } from '../../components/ui/input';
import { StatusChip } from '../../components/ui/status-chip';
import { cn, formatCurrencyBRL } from '../../lib/utils';
import { isSupabaseConfigured } from '../core/supabase';
import type { AuthSessionState, Category, Company, FinancialAccount, ProductService, Project, Transaction } from '../core/types';
import { formatDateBR, ModuleHeader, NativeSelect, Notice, SandboxGate, StatPill } from './components/moduleUi';
import {
  fetchAccountLines,
  fetchLinkedTransactionIds,
  fetchStatementImports,
  importStatement,
  resolveStatementLine,
  sha256OfBytes,
} from './integrationsApi';
import { extractPdfText } from './ocrReceiptParser';
import { OPERATION_TYPES, suggestOperationType, type OperationType } from './operationTypes';
import {
  decodeStatementBytes,
  detectStatementFormat,
  matchStatementLines,
  parseCSV,
  parseOFX,
  parsePdfStatementText,
  type LineMatchResult,
  type ParsedStatement,
} from './reconciliationEngine';
import { buildStatementActions, type StatementDecision } from './reconciliationPlan';
import { balanceDifference } from './statementLines';
import type { BankStatementImport, ReconciliationItem } from './types';

interface ReconciliationViewProps {
  session: AuthSessionState;
  companies: Company[];
  accounts: FinancialAccount[];
  categories: Category[];
  productsServices: ProductService[];
  projects: Project[];
  transactions: Transaction[];
  onRefresh: () => Promise<void>;
}

type Filter = 'pending' | 'resolved' | 'all';

const FILTER_LABEL: Record<Filter, string> = { pending: 'A classificar', resolved: 'Resolvidas', all: 'Todas' };
const RESOLUTION_LABEL = { confirmed: 'Conciliado', created: 'Lançamento criado', ignored: 'Ignorado' } as const;

type Editor =
  | { kind: 'create'; itemId: string; description: string; categoryId: string; productId: string; projectId: string }
  | { kind: 'transfer'; itemId: string; description: string; otherAccountId: string };

export const ReconciliationView: React.FC<ReconciliationViewProps> = ({
  session,
  companies,
  accounts,
  categories,
  productsServices,
  projects,
  transactions,
  onRefresh,
}) => {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [imports, setImports] = useState<BankStatementImport[]>([]);
  const [items, setItems] = useState<ReconciliationItem[]>([]);
  const [linked, setLinked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>('pending');
  const [busy, setBusy] = useState(false);
  const [busyItem, setBusyItem] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const shownAccount = useRef(accountId);
  shownAccount.current = accountId;

  const account = accounts.find((a) => a.id === accountId);
  const companyId = account?.company_id ?? '';
  const txById = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);
  const leafCategories = useMemo(
    () => categories.filter((c) => c.company_id === companyId && c.parent_id !== null && c.is_active),
    [categories, companyId]
  );
  const feeCategoryId = leafCategories.find((c) => c.code === '2.2')?.id ?? null;
  const accountLabel = (a: FinancialAccount) => {
    const comp = companies.find((c) => c.id === a.company_id);
    return `${a.name} · ${comp?.trade_name || comp?.legal_name || ''}`;
  };

  const load = useCallback(async (id: string) => {
    if (!isSupabaseConfigured || !id) return;
    const [allImports, lines, ids] = await Promise.all([fetchStatementImports(), fetchAccountLines(id), fetchLinkedTransactionIds(id)]);
    if (shownAccount.current !== id) return; // resposta de uma conta que já saiu da tela
    setImports(allImports.filter((i) => i.account_id === id));
    setItems(lines);
    setLinked(ids);
  }, []);

  useEffect(() => {
    setItems([]);
    setImports([]);
    setEditor(null);
    load(accountId).catch((err) => setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Falha ao carregar o extrato.' }));
  }, [accountId, load]);

  const pending = useMemo(() => items.filter((i) => i.resolution === 'pending'), [items]);

  // Sugestões recalculadas a cada carga: um lançamento criado depois da importação também casa
  const suggestions = useMemo(() => {
    const lines = pending.map((i, index) => ({ index, date: i.line_date, amount: i.amount, description: i.description, fitId: i.fit_id }));
    const results = matchStatementLines(lines, transactions, accountId, { alreadyReconciledIds: linked });
    return new Map<string, LineMatchResult>(pending.map((i, index) => [i.id, results[index]!]));
  }, [pending, transactions, accountId, linked]);

  const balance = useMemo(() => {
    const latest = imports
      .filter((i) => i.source_balance !== null && i.source_balance_date)
      .sort((a, b) => (b.source_balance_date ?? '').localeCompare(a.source_balance_date ?? ''))[0];
    if (!account || !latest) return null;
    const source = { amount: Number(latest.source_balance), date: latest.source_balance_date! };
    return { ...balanceDifference(account, transactions, source), date: source.date };
  }, [imports, account, transactions]);

  const handleFile = async (file: File) => {
    if (!account) {
      setFeedback({ tone: 'error', text: 'Selecione a conta do extrato.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const bytes = await file.arrayBuffer();
      const hash = await sha256OfBytes(bytes);
      let statement: ParsedStatement;
      if (file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf') {
        statement = parsePdfStatementText(await extractPdfText(bytes, 30));
      } else {
        const text = decodeStatementBytes(new Uint8Array(bytes));
        const format = detectStatementFormat(file.name, text);
        if (format === 'ofx') statement = parseOFX(text);
        else if (format === 'csv') statement = parseCSV(text);
        else throw new Error('Formato não reconhecido. Envie OFX, CSV ou PDF.');
      }
      if (statement.lines.length === 0) {
        throw new Error(statement.warnings.join(' ') || 'Nenhuma movimentação encontrada no arquivo.');
      }

      const out = await importStatement({ tenantId: session.userId, account, fileName: file.name, fileSha256: hash, statement, transactions });
      await load(account.id);
      setFilter('pending');
      const notes = [
        out.skippedDuplicates > 0 ? `${out.skippedDuplicates} já importada(s) antes.` : '',
        out.beforeStart > 0 ? `${out.beforeStart} anterior(es) à data do saldo inicial da conta, deixada(s) de fora.` : '',
        ...statement.warnings,
      ]
        .filter(Boolean)
        .join(' ');
      setFeedback({ tone: notes ? 'warning' : 'success', text: `${out.total} linha(s) nova(s). ${notes}` });
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Falha ao importar extrato.' });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const resolve = async (item: ReconciliationItem, decision: StatementDecision) => {
    if (!account) return;
    await resolveStatementLine(
      item.id,
      buildStatementActions({
        line: { date: item.line_date, amount: item.amount, description: item.description },
        account,
        accounts,
        categories,
        decision,
      })
    );
  };

  const run = async (itemId: string | null, fn: () => Promise<void>) => {
    if (itemId) setBusyItem(itemId);
    else setBusy(true);
    setFeedback(null);
    try {
      await fn();
      setEditor(null);
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Operação falhou.' });
    } finally {
      // Recarrega mesmo após falha: parte de um lote pode ter sido gravada
      await Promise.all([load(accountId), onRefresh()]).catch(() => undefined);
      setBusyItem(null);
      setBusy(false);
    }
  };

  const exact = pending.filter((i) => suggestions.get(i.id)?.status === 'exact_match');
  const confirmAllExact = () =>
    run(null, async () => {
      for (const item of exact) {
        const tx = txById.get(suggestions.get(item.id)?.transactionId ?? '');
        if (tx) await resolve(item, { kind: 'link', transaction: tx, mode: 'confirm', feeCategoryId });
      }
      setFeedback({ tone: 'success', text: `${exact.length} casamento(s) exato(s) confirmado(s).` });
    });

  const visible = items.filter((i) => (filter === 'all' ? true : filter === 'pending' ? i.resolution === 'pending' : i.resolution !== 'pending'));
  const otherAccounts = accounts.filter((a) => a.id !== accountId);

  return (
    <div className="space-y-6">
      <ModuleHeader
        eyebrow="Conciliação Bancária"
        title="Conciliação Bancária Inteligente"
        glossaryKey="conciliacao_bancaria"
        description="Importe o extrato (OFX, CSV ou PDF) e diga o que é cada linha: um lançamento que já existe, um novo, ou uma transferência entre as suas contas."
      />

      <SandboxGate isSandbox={!isSupabaseConfigured}>
        <Card>
          <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:p-6">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="rec-account">Conta do extrato</Label>
              <NativeSelect
                id="rec-account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                options={accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))}
              />
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".ofx,.qfx,.csv,.txt,.pdf,application/pdf,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
              }}
            />
            <Button disabled={busy || !accountId} onClick={() => fileRef.current?.click()}>
              {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
              <span>{busy ? 'Processando…' : 'Importar extrato'}</span>
            </Button>
          </CardContent>
        </Card>

        {feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatPill label="A classificar" value={pending.length} tone={pending.length > 0 ? 'warning' : 'positive'} />
          <StatPill label={balance ? `Banco em ${formatDateBR(balance.date)}` : 'Saldo do banco'} value={balance ? formatCurrencyBRL(balance.source) : '—'} />
          <StatPill label="Sistema na mesma data" value={balance ? formatCurrencyBRL(balance.system) : '—'} />
          <StatPill
            label="Diferença"
            value={balance ? formatCurrencyBRL(balance.difference) : '—'}
            tone={!balance ? 'neutral' : balance.difference === 0 ? 'positive' : 'alert'}
          />
        </div>
        {!balance && <p className="text-[12px] text-[#72787D]">A comparação de saldo aparece quando o extrato informa o saldo (arquivos OFX).</p>}

        {items.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Como funciona</CardTitle>
              <CardDescription>Exporte o extrato do internet banking em OFX (recomendado), CSV ou PDF.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 pt-0 text-[13px] text-[#42484C] dark:text-[#9DB0C2]">
              <p><strong>Confirmar:</strong> a linha corresponde a um lançamento que já existe.</p>
              <p><strong>Transferência:</strong> o dinheiro foi para outra conta sua. Escolha a conta: o lançamento aparece nas duas e não vira receita nem despesa.</p>
              <p><strong>Criar lançamento:</strong> movimento novo, já pago na data do extrato.</p>
              <p>Importar de novo o mesmo período não repete linhas.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
                  <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} onClick={() => setFilter(f)}>
                    {FILTER_LABEL[f]}
                  </Button>
                ))}
              </div>
              {exact.length > 0 && (
                <Button size="sm" disabled={busy} onClick={() => void confirmAllExact()}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Confirmar {exact.length} exata(s)
                </Button>
              )}
            </div>

            {visible.length === 0 && <Notice tone="success">Nada pendente neste filtro.</Notice>}

            <div className="space-y-2">
              {visible.map((item) => {
                const match = suggestions.get(item.id);
                const tx = match?.transactionId ? txById.get(match.transactionId) : undefined;
                const isBusy = busy || busyItem === item.id;
                const type = (item.operation_type as OperationType | null) ?? suggestOperationType(item.description, item.amount);
                return (
                  <Card key={item.id} className={cn(item.resolution !== 'pending' && 'opacity-60')}>
                    <CardContent className="space-y-3 p-3 sm:p-4">
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#72787D]">
                            {formatDateBR(item.line_date)} · {OPERATION_TYPES[type]}
                          </p>
                          <p className="truncate text-[13px] font-medium" title={item.description}>{item.description}</p>
                          <p className={cn('text-[15px] font-semibold tabular-nums', item.amount < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : 'text-[#047857] dark:text-[#68DBA9]')}>
                            {formatCurrencyBRL(item.amount)}
                          </p>
                        </div>
                        {item.resolution === 'pending' && (
                          <div className="min-w-0">
                            {tx ? (
                              <>
                                <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#72787D]">
                                  Sugestão · {formatDateBR(tx.payment_date ?? tx.due_date)}
                                  {tx.transaction_type === 'transfer' ? ' · Transferência' : ''}
                                </p>
                                <p className="truncate text-[13px] font-medium">{tx.description}</p>
                                <p className="text-[15px] font-semibold tabular-nums">{formatCurrencyBRL(tx.amount)}</p>
                                <p className="text-[11px] text-[#72787D]">{match?.reasons.join(' · ')}</p>
                              </>
                            ) : (
                              <p className="text-[12px] text-[#72787D]">Nenhum lançamento compatível no sistema.</p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {item.resolution !== 'pending' ? (
                          <StatusChip variant="neutral">{RESOLUTION_LABEL[item.resolution]}</StatusChip>
                        ) : (
                          <>
                            {tx && (
                              <Button size="sm" disabled={isBusy} onClick={() => void run(item.id, () => resolve(item, { kind: 'link', transaction: tx, mode: 'confirm', feeCategoryId }))}>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Confirmar
                              </Button>
                            )}
                            {tx && match?.status === 'partial_match' && Math.abs(match.amountDiff ?? 0) >= 0.01 && (
                              <>
                                <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void run(item.id, () => resolve(item, { kind: 'link', transaction: tx, mode: 'adjust_amount', feeCategoryId }))}>
                                  Ajustar valor para {formatCurrencyBRL(Math.abs(item.amount))}
                                </Button>
                                <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void run(item.id, () => resolve(item, { kind: 'link', transaction: tx, mode: 'record_fee', feeCategoryId }))}>
                                  Lançar diferença como taxa
                                </Button>
                              </>
                            )}
                            {otherAccounts.length > 0 && (
                              <Button size="sm" variant="outline" disabled={isBusy} onClick={() => setEditor({ kind: 'transfer', itemId: item.id, description: item.description, otherAccountId: '' })}>
                                <ArrowLeftRight className="h-3.5 w-3.5" />
                                Transferência
                              </Button>
                            )}
                            <Button size="sm" variant="outline" disabled={isBusy} onClick={() => setEditor({ kind: 'create', itemId: item.id, description: item.description, categoryId: '', productId: '', projectId: '' })}>
                              <Plus className="h-3.5 w-3.5" />
                              Criar lançamento
                            </Button>
                            <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => void run(item.id, () => resolve(item, { kind: 'ignore' }))}>
                              <XCircle className="h-3.5 w-3.5" />
                              Ignorar
                            </Button>
                          </>
                        )}
                      </div>

                      {editor?.itemId === item.id && item.resolution === 'pending' && (
                        <div className="space-y-3 rounded-[6px] border border-[#E2E8F0] p-3 dark:border-[#1E2F3F]">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="space-y-1 sm:col-span-2">
                              <Label htmlFor={`desc-${item.id}`}>Descrição</Label>
                              <Input id={`desc-${item.id}`} value={editor.description} onChange={(e) => setEditor({ ...editor, description: e.target.value })} />
                            </div>
                            {editor.kind === 'transfer' ? (
                              <div className="space-y-1 sm:col-span-2">
                                <Label htmlFor={`other-${item.id}`}>{item.amount < 0 ? 'Para qual conta foi?' : 'De qual conta veio?'}</Label>
                                <NativeSelect
                                  id={`other-${item.id}`}
                                  value={editor.otherAccountId}
                                  onChange={(e) => setEditor({ ...editor, otherAccountId: e.target.value })}
                                  placeholder="Escolha a conta"
                                  options={otherAccounts.map((a) => ({ value: a.id, label: accountLabel(a) }))}
                                />
                              </div>
                            ) : (
                              <>
                                <div className="space-y-1">
                                  <Label>Categoria</Label>
                                  <NativeSelect
                                    value={editor.categoryId}
                                    onChange={(e) => setEditor({ ...editor, categoryId: e.target.value })}
                                    placeholder="Sem categoria"
                                    options={leafCategories
                                      .filter((c) => (item.amount > 0 ? c.direction !== 'outflow' : c.direction !== 'inflow'))
                                      .map((c) => ({ value: c.id, label: `${c.code} ${c.name}` }))}
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label>Produto/serviço</Label>
                                  <NativeSelect
                                    value={editor.productId}
                                    onChange={(e) => setEditor({ ...editor, productId: e.target.value })}
                                    placeholder="Nenhum"
                                    options={productsServices
                                      .filter((p) => p.is_active && (p.company_id === companyId || p.company_id === null))
                                      .map((p) => ({ value: p.id, label: p.name }))}
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label>Projeto</Label>
                                  <NativeSelect
                                    value={editor.projectId}
                                    onChange={(e) => setEditor({ ...editor, projectId: e.target.value })}
                                    placeholder="Nenhum"
                                    options={projects
                                      .filter((p) => p.company_id === companyId && p.status !== 'canceled')
                                      .map((p) => ({ value: p.id, label: p.name }))}
                                  />
                                </div>
                              </>
                            )}
                          </div>
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setEditor(null)}>
                              Cancelar
                            </Button>
                            <Button
                              size="sm"
                              disabled={isBusy || (editor.kind === 'transfer' && !editor.otherAccountId)}
                              onClick={() =>
                                void run(item.id, () =>
                                  resolve(
                                    item,
                                    editor.kind === 'transfer'
                                      ? { kind: 'transfer', otherAccountId: editor.otherAccountId, description: editor.description }
                                      : {
                                          kind: 'create',
                                          description: editor.description,
                                          categoryId: editor.categoryId || null,
                                          productId: editor.productId || null,
                                          projectId: editor.projectId || null,
                                        }
                                  )
                                )
                              }
                            >
                              {editor.kind === 'transfer' ? 'Registrar transferência' : `Lançar como ${item.amount > 0 ? 'receita' : 'despesa'} paga`}
                            </Button>
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        )}
      </SandboxGate>
    </div>
  );
};
