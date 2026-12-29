import { ArrowLeftRight, CheckCircle2, CreditCard, FileUp, Landmark, Plus, RefreshCw, XCircle } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { Input, Label } from '../../components/ui/input';
import { StatusChip } from '../../components/ui/status-chip';
import { cn, formatCurrencyBRL } from '../../lib/utils';
import { isSupabaseConfigured } from '../core/supabase';
import { payDebtInstallment } from '../core/repository';
import { inheritFrom, reversalCandidates, reversalCategories, validateReversal } from '../core/reversal';
import type {
  AuthSessionState,
  Category,
  Company,
  Debt,
  DebtInstallment,
  FinancialAccount,
  ProductService,
  Project,
  Transaction,
  CrossKind,
} from '../core/types';
import { formatDateBR, ModuleHeader, NativeSelect, Notice, SandboxGate, StatPill } from './components/moduleUi';
import {
  fetchAccountLines,
  fetchLinkedTransactionIds,
  fetchStatementImports,
  fetchRefundableCharges,
  type ChargeIncome,
  fetchStatementRules,
  importStatement,
  resolveStatementLine,
  saveStatementRule,
  setStatementRuleActive,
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
  suggestSumMatches,
  type LineMatchResult,
  type ParsedStatement,
} from './reconciliationEngine';
import {
  buildStatementActions,
  installmentSurcharge,
  natureCategoryId,
  STATEMENT_NATURES,
  type StatementDecision,
  type StatementNature, paymentSourceOf,
} from './reconciliationPlan';
import { balanceDifference, normalizeStatementText } from './statementLines';
import { CREATED_BY_RULE, type StatementRule } from './statementRules';
import type { BankStatementImport, ReconciliationItem } from './types';
import { ImportsCard } from './components/ImportsCard';
import { isPersonal, isPersonalView } from '../core/workspaceSpace';
import { CROSS_KIND_LABELS, CROSS_NATURES, crossKindsForLine, type CrossNature } from '../core/crossMovements';

interface ReconciliationViewProps {
  session: AuthSessionState;
  companies: Company[];
  accounts: FinancialAccount[];
  categories: Category[];
  productsServices: ProductService[];
  projects: Project[];
  transactions: Transaction[];
  debts: Debt[];
  debtInstallments: DebtInstallment[];
  onRefresh: () => Promise<void>;
  /** Spec 012: cadastros dos dois lados, só para o movimento entre empresa e Pessoal. */
  bothSides?: { companies: Company[]; accounts: FinancialAccount[]; categories: Category[] };
}

type Filter = 'pending' | 'resolved' | 'all';

const FILTER_LABEL: Record<Filter, string> = { pending: 'A classificar', resolved: 'Resolvidas', all: 'Todas' };
const RESOLUTION_LABEL = { confirmed: 'Conciliado', created: 'Lançamento criado', ignored: 'Ignorado' } as const;

type Editor =
  | {
      kind: 'create';
      itemId: string;
      saveRule: boolean;
      ruleText: string;
      description: string;
      otherAccountId: string; // conta da empresa dona da despesa, quando não é a desta conta
      reversal: boolean; // a entrada devolve uma despesa (spec 014)
      reversalOfId: string;
      nature: StatementNature | '';
      categoryId: string;
      productId: string;
      projectId: string;
    }
  | { kind: 'transfer'; itemId: string; description: string; otherAccountId: string; saveRule: boolean; ruleText: string }
  | { kind: 'installment'; itemId: string; installmentId: string }
  | { kind: 'cross'; itemId: string; crossKind: CrossKind; nature: CrossNature | ''; categoryId: string; otherAccountId: string; description: string }
  | { kind: 'card_bill'; itemId: string; cardAccountId: string; competenceDate: string; parts: Array<{ categoryId: string; amount: string }> };

const NATURE_LABELS: Record<CrossNature, string> = {
  prolabore: 'Pró-labore',
  profit_distribution: 'Distribuição de lucros',
  contribution: 'Aporte',
  owner_loan: 'Empréstimo',
};

/** Spec 012: campos da linha que é dinheiro entre empresa e Pessoal. */
function CrossFields({ itemId, editor, amount, side, accountCompanyId, otherAccounts, companies, categories, onChange }: {
  itemId: string;
  editor: Extract<Editor, { kind: 'cross' }>;
  amount: number;
  side: 'business' | 'personal';
  accountCompanyId: string;
  otherAccounts: FinancialAccount[];
  companies: Company[];
  categories: Category[];
  onChange: (patch: Partial<Extract<Editor, { kind: 'cross' }>>) => void;
}) {
  const natures = CROSS_NATURES[editor.crossKind];
  const other = otherAccounts.find((a) => a.id === editor.otherAccountId);
  // A despesa é sempre do outro lado: o banco desta linha só pagou por ele
  const debtorCompanyId = natures ? other?.company_id : undefined;
  const nameOf = (a: FinancialAccount) => {
    const owner = companies.find((c) => c.id === a.company_id);
    return side === 'personal' && owner ? `${a.name} · ${owner.trade_name ?? owner.legal_name}` : a.name;
  };
  return (
    <>
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor={`cross-desc-${itemId}`}>Descrição</Label>
        <Input id={`cross-desc-${itemId}`} value={editor.description} onChange={(e) => onChange({ description: e.target.value })} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`cross-kind-${itemId}`}>O que aconteceu</Label>
        <NativeSelect
          id={`cross-kind-${itemId}`}
          value={editor.crossKind}
          onChange={(e) => onChange({ crossKind: e.target.value as CrossKind, nature: '', categoryId: '' })}
          options={crossKindsForLine(side, amount).map((k) => ({ value: k, label: CROSS_KIND_LABELS[k] }))}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`cross-account-${itemId}`}>{side === 'personal' ? 'Conta da empresa' : 'Conta pessoal'}</Label>
        <NativeSelect
          id={`cross-account-${itemId}`}
          value={editor.otherAccountId}
          onChange={(e) => onChange({ otherAccountId: e.target.value, categoryId: '' })}
          placeholder="Escolha a conta"
          options={otherAccounts.map((a) => ({ value: a.id, label: nameOf(a) }))}
        />
      </div>
      {natures && (
        <>
          <div className="space-y-1">
            <Label htmlFor={`cross-nature-${itemId}`}>Tratar como</Label>
            <NativeSelect
              id={`cross-nature-${itemId}`}
              value={editor.nature}
              onChange={(e) => onChange({ nature: e.target.value as CrossNature | '' })}
              placeholder="Escolha"
              options={natures.map((n) => ({ value: n, label: NATURE_LABELS[n] }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`cross-category-${itemId}`}>Categoria da despesa paga</Label>
            <NativeSelect
              id={`cross-category-${itemId}`}
              value={editor.categoryId}
              onChange={(e) => onChange({ categoryId: e.target.value })}
              placeholder="Escolha"
              options={categories
                .filter((c) => c.company_id === debtorCompanyId && c.company_id !== accountCompanyId && c.parent_id !== null && c.is_active && c.direction === 'outflow')
                .map((c) => ({ value: c.id, label: `${c.code} ${c.name}` }))}
            />
          </div>
        </>
      )}
    </>
  );
}

export const ReconciliationView: React.FC<ReconciliationViewProps> = ({
  session,
  companies,
  accounts,
  categories,
  productsServices,
  projects,
  transactions,
  debts,
  debtInstallments,
  onRefresh,
  bothSides,
}) => {
  // Contas do outro lado: empresas quando se está no Pessoal, e o contrário
  const side = isPersonalView(companies) ? 'personal' : 'business';
  const otherSideAccounts = (bothSides?.accounts ?? []).filter((a) => {
    const owner = bothSides?.companies.find((c) => c.id === a.company_id);
    return a.is_active && owner && isPersonal(owner) !== (side === 'personal');
  });
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [imports, setImports] = useState<BankStatementImport[]>([]);
  const [items, setItems] = useState<ReconciliationItem[]>([]);
  const [linked, setLinked] = useState<Set<string>>(new Set());
  const [rules, setRules] = useState<StatementRule[]>([]);
  // Spec 009: cobranças conhecidas das linhas de estorno ainda a classificar
  const [charges, setCharges] = useState<Map<string, ChargeIncome>>(new Map());
  // Spec 012: cada lado só vê as próprias regras (regra sem conta vale pelo que ela referencia)
  const sideRules = rules.filter(
    (r) =>
      (!r.account_id || accounts.some((a) => a.id === r.account_id)) &&
      (!r.category_id || categories.some((c) => c.id === r.category_id)) &&
      (!r.other_account_id || accounts.some((a) => a.id === r.other_account_id))
  );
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
  // No formulário de criação, a empresa dona da despesa pode ser outra
  const ownerCompanyId =
    (editor?.kind === 'create' && accounts.find((a) => a.id === editor.otherAccountId)?.company_id) || companyId;
  const leafCategories = useMemo(
    () => categories.filter((c) => c.company_id === ownerCompanyId && c.parent_id !== null && c.is_active),
    [categories, ownerCompanyId]
  );
  const feeCategoryId = categories.find((c) => c.company_id === companyId && c.code === '2.2')?.id ?? null;
  const companyName = (id: string) => {
    const comp = companies.find((c) => c.id === id);
    return comp?.trade_name || comp?.legal_name || '';
  };
  const accountLabel = (a: FinancialAccount) =>
    isPersonalView(companies) ? a.name : `${a.name} · ${companyName(a.company_id)}`;

  const load = useCallback(async (id: string) => {
    if (!isSupabaseConfigured || !id) return;
    const [allImports, lines, ids, allRules] = await Promise.all([
      fetchStatementImports(),
      fetchAccountLines(id),
      fetchLinkedTransactionIds(id),
      fetchStatementRules(),
    ]);
    const refundable = await fetchRefundableCharges(
      lines.flatMap((l) => {
        const source = paymentSourceOf(l.line_key);
        return l.resolution === 'pending' && l.operation_type === 'refund' && l.payment_ref && source ? [{ source, ref: l.payment_ref }] : [];
      })
    );
    if (shownAccount.current !== id) return; // resposta de uma conta que já saiu da tela
    setCharges(refundable);
    setImports(allImports.filter((i) => i.account_id === id));
    setItems(lines);
    setLinked(ids);
    setRules(allRules.filter((r) => r.account_id === null || r.account_id === id));
  }, []);

  useEffect(() => {
    setItems([]);
    setImports([]);
    setRules([]);
    setCharges(new Map());
    setEditor(null);
    load(accountId).catch((err) => setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Falha ao carregar o extrato.' }));
  }, [accountId, load]);

  const pending = useMemo(() => items.filter((i) => i.resolution === 'pending'), [items]);

  // Sugestões recalculadas a cada carga: um lançamento criado depois da importação também casa
  const suggestions = useMemo(() => {
    const lines = pending.map((i, index) => ({ index, date: i.line_date, amount: i.amount, description: i.description, fitId: i.fit_id }));
    const results = matchStatementLines(lines, transactions, accountId, { alreadyReconciledIds: linked });
    const sums = suggestSumMatches(lines, results, transactions, accountId, linked);
    return new Map<string, LineMatchResult & { sumIds?: string[] }>(
      pending.map((i, index) => [i.id, { ...results[index]!, sumIds: sums.get(index) }])
    );
  }, [pending, transactions, accountId, linked]);

  // Parcelas em aberto das dívidas da empresa desta conta
  const openInstallments = useMemo(() => {
    const debtById = new Map(debts.filter((d) => d.company_id === companyId).map((d) => [d.id, d]));
    return debtInstallments
      .filter((i) => (i.status === 'pending' || i.status === 'overdue') && debtById.has(i.debt_id))
      .sort((a, b) => a.due_date.localeCompare(b.due_date))
      .map((i) => ({ ...i, debt: debtById.get(i.debt_id)! }));
  }, [debts, debtInstallments, companyId]);

  const balance = useMemo(() => {
    const latest = imports
      .filter((i) => i.source_balance !== null && i.source_balance_date)
      .sort((a, b) => (b.source_balance_date ?? '').localeCompare(a.source_balance_date ?? ''))[0];
    if (!account || !latest) return null;
    const source = { amount: Number(latest.source_balance), date: latest.source_balance_date! };
    return { ...balanceDifference(account, transactions, source), date: source.date };
  }, [imports, account, transactions]);

  // Spec 009: saldo do provedor na véspera da data de início, para o titular conferir o saldo inicial
  const eveBalance = useMemo(() => {
    const found = imports.find((i) => i.source_opening_balance !== null && i.source_opening_balance !== undefined);
    if (!account?.opening_balance_date || !found) return null;
    const eve = new Date(`${account.opening_balance_date}T00:00:00Z`);
    eve.setUTCDate(eve.getUTCDate() - 1);
    return { amount: Number(found.source_opening_balance), date: eve.toISOString().slice(0, 10) };
  }, [imports, account]);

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

      const out = await importStatement({ tenantId: session.userId, account, fileName: file.name, fileSha256: hash, statement, transactions, accounts, categories });
      if (out.byRule > 0) await onRefresh();
      await load(account.id);
      setFilter('pending');
      const notes = [
        out.skippedDuplicates > 0 ? `${out.skippedDuplicates} já importada(s) antes.` : '',
        out.beforeStart > 0 ? `${out.beforeStart} anterior(es) à data do saldo inicial da conta, deixada(s) de fora.` : '',
        out.byRule > 0 ? `${out.byRule} resolvida(s) pelas suas regras.` : '',
        out.rulesSkipped ? 'As regras não puderam ser aplicadas desta vez; as linhas continuam a classificar.' : '',
        out.ruleFailures > 0 ? `${out.ruleFailures} com regra que não pôde ser aplicada; continuam a classificar.` : '',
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
        line: { date: item.line_date, amount: item.amount, description: item.description, counterparty: item.counterparty_name },
        account,
        accounts,
        categories,
        decision,
        both: bothSides,
      })
    );
  };

  // Baixa a parcela pelo módulo de dívidas e liga a linha ao principal e aos juros
  const payInstallment = async (item: ReconciliationItem, installmentId: string) => {
    const installment = openInstallments.find((i) => i.id === installmentId);
    if (!account || !installment) return;
    const extra = installmentSurcharge({
      line: { date: item.line_date, amount: item.amount, description: item.description },
      installment,
      account,
      categories,
    });
    const ids = await payDebtInstallment(session.userId, session.email, { installmentId, accountId: account.id, paymentDate: item.line_date });
    await resolveStatementLine(item.id, {
      resolution: 'apply',
      operation_type: 'loan',
      link: ids.map((id) => ({ transaction_id: id, settle: false })),
      create: extra,
    });
  };

  // Guarda a decisão como regra, para as próximas importações
  const resolveAndRemember = async (item: ReconciliationItem, current: Extract<Editor, { kind: 'create' | 'transfer' }>) => {
    if (current.saveRule && normalizeStatementText(current.ruleText).length < 3) {
      throw new Error('O texto da regra precisa de ao menos 3 caracteres.');
    }
    if (current.kind === 'create' && current.reversal) {
      const original = current.reversalOfId ? (txById.get(current.reversalOfId) ?? null) : null;
      const refused = validateReversal(
        { company_id: companyId, amount: item.amount, category_id: current.categoryId || null },
        original,
        transactions
      );
      if (refused) throw new Error(refused);
    }
    await resolve(
      item,
      current.kind === 'transfer'
        ? { kind: 'transfer', otherAccountId: current.otherAccountId, description: current.description }
        : {
            kind: 'create',
            description: current.description,
            categoryId: current.categoryId || null,
            productId: current.productId || null,
            projectId: current.projectId || null,
            otherAccountId: current.otherAccountId || undefined,
            reversal: current.reversal ? { originalId: current.reversalOfId || null } : undefined,
          }
    );
    if (!current.saveRule) return;
    await saveStatementRule(session.userId, {
      account_id: accountId,
      direction: item.amount > 0 ? 'in' : 'out',
      match_text: current.ruleText,
      operation_type:
        current.kind === 'transfer' ? 'transfer' : ((item.operation_type as OperationType | null) ?? suggestOperationType(item.description, item.amount)),
      category_id: current.kind === 'create' ? current.categoryId || null : null,
      other_account_id: current.otherAccountId || null,
    });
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
  const otherCompanyAccounts = accounts.filter((a) => a.company_id !== companyId);
  const cardAccounts = otherAccounts.filter((a) => a.account_type === 'credit_card');

  const toDecimal = (value: string) => Number(value.replace(/\./g, '').replace(',', '.')) || 0;
  const billRemaining = (amount: number) =>
    editor?.kind === 'card_bill' ? Math.round((Math.abs(amount) - editor.parts.reduce((s, p) => s + toDecimal(p.amount), 0)) * 100) / 100 : 0;

  return (
    <div className="space-y-6">
      <ModuleHeader
        eyebrow="Conciliação Bancária"
        title="Conciliação Bancária Inteligente"
        glossaryKey="conciliacao_bancaria"
        description="Importe o extrato (OFX, CSV ou PDF; no Asaas, Mercado Pago e Sicoob, use Importar movimentações em Integrações) e diga o que é cada linha: um lançamento que já existe, um novo, ou uma transferência entre as suas contas."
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
        {!balance && (
          <p className="text-[12px] text-[#72787D]">A comparação de saldo aparece quando o extrato informa o saldo (arquivo OFX ou movimentações do Asaas).</p>
        )}
        {eveBalance && account && (
          <p className="text-[12px] text-[#72787D]">
            Saldo do Asaas em {formatDateBR(eveBalance.date)}, véspera da data de início: <strong>{formatCurrencyBRL(eveBalance.amount)}</strong>. Saldo inicial
            informado na conta: <strong>{formatCurrencyBRL(account.opening_balance ?? 0)}</strong>.
          </p>
        )}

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
                const sum = (match?.sumIds ?? []).map((id) => txById.get(id)).filter((t): t is Transaction => !!t);
                // Quando a soma fecha o valor, ela vale mais que um par só aproximado
                const tx = !sum.length && match?.transactionId ? txById.get(match.transactionId) : undefined;
                const isBusy = busy || busyItem === item.id;
                const source = paymentSourceOf(item.line_key);
                const charge =
                  item.resolution === 'pending' && item.operation_type === 'refund' && item.amount < 0 && !tx && !sum.length && item.payment_ref && source
                    ? charges.get(`${source}:${item.payment_ref}`)
                    : undefined;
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
                          {item.counterparty_name && <p className="truncate text-[12px] text-[#72787D]">Para {item.counterparty_name}</p>}
                          <p className={cn('text-[15px] font-semibold tabular-nums', item.amount < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : 'text-[#047857] dark:text-[#68DBA9]')}>
                            {formatCurrencyBRL(item.amount)}
                          </p>
                        </div>
                        {item.resolution === 'pending' && (
                          <div className="min-w-0">
                            {sum.length > 0 ? (
                              <>
                                <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#72787D]">
                                  Sugestão · soma de {sum.length} lançamentos
                                </p>
                                {sum.map((t) => (
                                  <p key={t.id} className="truncate text-[13px]">
                                    <span className="font-semibold tabular-nums">{formatCurrencyBRL(t.amount)}</span> · {t.description}
                                  </p>
                                ))}
                              </>
                            ) : tx ? (
                              <>
                                <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#72787D]">
                                  Sugestão · {formatDateBR(tx.payment_date ?? tx.due_date)}
                                  {tx.transaction_type === 'transfer' ? ' · Transferência' : ''}
                                </p>
                                <p className="truncate text-[13px] font-medium">{tx.description}</p>
                                <p className="text-[15px] font-semibold tabular-nums">{formatCurrencyBRL(tx.amount)}</p>
                                <p className="text-[11px] text-[#72787D]">{match?.reasons.join(' · ')}</p>
                              </>
                            ) : charge ? (
                              <>
                                <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#72787D]">Sugestão · estorno de cobrança</p>
                                <p className="truncate text-[13px] font-medium">{charge.description}</p>
                                <p className="text-[11px] text-[#72787D]">Lança uma despesa de estorno, sem categoria (ajuste depois em Lançamentos).</p>
                              </>
                            ) : (
                              <p className="text-[12px] text-[#72787D]">Nenhum lançamento compatível no sistema.</p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {item.resolution !== 'pending' ? (
                          <>
                            <StatusChip variant="neutral">{RESOLUTION_LABEL[item.resolution]}</StatusChip>
                            {txById.get(item.resolved_transaction_id ?? '')?.notes?.includes(CREATED_BY_RULE) && (
                              <StatusChip variant="neutral">Por regra</StatusChip>
                            )}
                          </>
                        ) : (
                          <>
                            {sum.length > 0 && (
                              <Button size="sm" disabled={isBusy} onClick={() => void run(item.id, () => resolve(item, { kind: 'link_many', transactions: sum }))}>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Confirmar soma
                              </Button>
                            )}
                            {charge && (
                              <Button
                                size="sm"
                                disabled={isBusy}
                                onClick={() =>
                                  void run(item.id, () =>
                                    resolve(item, {
                                      kind: 'refund',
                                      source: source!,
                                      paymentRef: item.payment_ref!,
                                      description: charge.description,
                                      counterparty: charge.counterparty_name,
                                      productId: charge.product_service_id,
                                      projectId: charge.project_id,
                                    })
                                  )
                                }
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Confirmar estorno
                              </Button>
                            )}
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
                              <Button size="sm" variant="outline" disabled={isBusy} onClick={() => setEditor({ kind: 'transfer', itemId: item.id, description: item.description, otherAccountId: '', saveRule: false, ruleText: normalizeStatementText(item.description) })}>
                                <ArrowLeftRight className="h-3.5 w-3.5" />
                                Transferência
                              </Button>
                            )}
                            {item.amount < 0 && openInstallments.length > 0 && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() =>
                                  setEditor({
                                    kind: 'installment',
                                    itemId: item.id,
                                    installmentId: openInstallments.find((i) => Math.abs(i.total_amount + item.amount) < 0.01)?.id ?? '',
                                  })
                                }
                              >
                                <Landmark className="h-3.5 w-3.5" />
                                Parcela de empréstimo
                              </Button>
                            )}
                            {item.amount < 0 && cardAccounts.length > 0 && account?.account_type !== 'credit_card' && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() =>
                                  setEditor({
                                    kind: 'card_bill',
                                    itemId: item.id,
                                    cardAccountId: cardAccounts.length === 1 ? cardAccounts[0]!.id : '',
                                    competenceDate: item.line_date,
                                    parts: [{ categoryId: '', amount: Math.abs(item.amount).toFixed(2).replace('.', ',') }],
                                  })
                                }
                              >
                                <CreditCard className="h-3.5 w-3.5" />
                                Fatura do cartão
                              </Button>
                            )}
                            <Button size="sm" variant="outline" disabled={isBusy} onClick={() => setEditor({ kind: 'create', saveRule: false, ruleText: normalizeStatementText(item.description), itemId: item.id, description: item.description, otherAccountId: '', reversal: false, reversalOfId: '', nature: '', categoryId: '', productId: '', projectId: '' })}>
                              <Plus className="h-3.5 w-3.5" />
                              Criar lançamento
                            </Button>
                            {otherSideAccounts.length > 0 && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() =>
                                  setEditor({
                                    kind: 'cross',
                                    itemId: item.id,
                                    crossKind: crossKindsForLine(side, item.amount)[0]!,
                                    nature: '',
                                    categoryId: '',
                                    otherAccountId: otherSideAccounts.length === 1 ? otherSideAccounts[0]!.id : '',
                                    description: item.description,
                                  })
                                }
                              >
                                <ArrowLeftRight className="h-3.5 w-3.5" />
                                {side === 'personal' ? 'Movimento com a empresa' : 'Movimento com o Pessoal'}
                              </Button>
                            )}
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
                            {(editor.kind === 'create' || editor.kind === 'transfer') && (
                              <div className="space-y-1 sm:col-span-2">
                                <Label htmlFor={`desc-${item.id}`}>Descrição</Label>
                                <Input id={`desc-${item.id}`} value={editor.description} onChange={(e) => setEditor({ ...editor, description: e.target.value })} />
                              </div>
                            )}
                            {editor.kind === 'cross' ? (
                              <CrossFields
                                itemId={item.id}
                                editor={editor}
                                amount={item.amount}
                                side={side}
                                accountCompanyId={companyId}
                                otherAccounts={otherSideAccounts}
                                companies={bothSides?.companies ?? []}
                                categories={bothSides?.categories ?? []}
                                onChange={(patch) => setEditor({ ...editor, ...patch })}
                              />
                            ) : editor.kind === 'card_bill' ? (
                              <>
                                <div className="space-y-1">
                                  <Label htmlFor={`card-${item.id}`}>Cartão</Label>
                                  <NativeSelect
                                    id={`card-${item.id}`}
                                    value={editor.cardAccountId}
                                    onChange={(e) =>
                                      setEditor({ ...editor, cardAccountId: e.target.value, parts: editor.parts.map((p) => ({ ...p, categoryId: '' })) })
                                    }
                                    placeholder="Escolha o cartão"
                                    options={cardAccounts.map((a) => ({ value: a.id, label: accountLabel(a) }))}
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label htmlFor={`bill-date-${item.id}`}>Competência da fatura</Label>
                                  <Input
                                    id={`bill-date-${item.id}`}
                                    type="date"
                                    value={editor.competenceDate}
                                    onChange={(e) => setEditor({ ...editor, competenceDate: e.target.value })}
                                  />
                                </div>
                                <div className="space-y-2 sm:col-span-2">
                                  {editor.parts.map((part, index) => {
                                    const update = (patch: Partial<typeof part>) =>
                                      setEditor({ ...editor, parts: editor.parts.map((p, i) => (i === index ? { ...p, ...patch } : p)) });
                                    const cardCompany = accounts.find((a) => a.id === editor.cardAccountId)?.company_id;
                                    return (
                                      <div key={index} className="flex gap-2">
                                        <NativeSelect
                                          aria-label={`Categoria ${index + 1}`}
                                          value={part.categoryId}
                                          onChange={(e) => update({ categoryId: e.target.value })}
                                          placeholder="Categoria"
                                          options={categories
                                            .filter((c) => c.company_id === cardCompany && c.parent_id !== null && c.is_active && c.direction !== 'inflow')
                                            .map((c) => ({ value: c.id, label: `${c.code} ${c.name}` }))}
                                        />
                                        <Input
                                          aria-label={`Valor ${index + 1}`}
                                          className="w-32"
                                          inputMode="decimal"
                                          value={part.amount}
                                          onChange={(e) => update({ amount: e.target.value })}
                                        />
                                        {editor.parts.length > 1 && (
                                          <Button size="sm" variant="ghost" aria-label="Remover categoria" onClick={() => setEditor({ ...editor, parts: editor.parts.filter((_, i) => i !== index) })}>
                                            <XCircle className="h-3.5 w-3.5" />
                                          </Button>
                                        )}
                                      </div>
                                    );
                                  })}
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <Button size="sm" variant="outline" onClick={() => setEditor({ ...editor, parts: [...editor.parts, { categoryId: '', amount: '' }] })}>
                                      <Plus className="h-3.5 w-3.5" />
                                      Outra categoria
                                    </Button>
                                    <span className="text-[12px] tabular-nums text-[#72787D]">
                                      {billRemaining(item.amount) === 0 ? 'Valor todo distribuído' : `Falta distribuir ${formatCurrencyBRL(billRemaining(item.amount))}`}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#72787D]">
                                    As despesas entram na conta do cartão, que volta a zero. Se a fatura já foi lançada, use Transferência.
                                  </p>
                                </div>
                              </>
                            ) : editor.kind === 'installment' ? (
                              <div className="space-y-1 sm:col-span-2">
                                <Label htmlFor={`inst-${item.id}`}>Qual parcela foi paga?</Label>
                                <NativeSelect
                                  id={`inst-${item.id}`}
                                  value={editor.installmentId}
                                  onChange={(e) => setEditor({ ...editor, installmentId: e.target.value })}
                                  placeholder="Escolha a parcela"
                                  options={openInstallments.map((i) => ({
                                    value: i.id,
                                    label: `${i.debt.title} · ${i.installment_number}/${i.debt.total_installments} · vence ${formatDateBR(i.due_date)} · ${formatCurrencyBRL(i.total_amount)}`,
                                  }))}
                                />
                                <p className="text-[11px] text-[#72787D]">
                                  A parcela recebe baixa. Só os juros entram na DRE; o que o banco cobrou acima da parcela entra como encargo.
                                </p>
                              </div>
                            ) : editor.kind === 'transfer' ? (
                              <div className="space-y-1 sm:col-span-2">
                                <Label htmlFor={`other-${item.id}`}>{item.amount < 0 ? 'Para qual conta foi?' : 'De qual conta veio?'}</Label>
                                <NativeSelect
                                  id={`other-${item.id}`}
                                  value={editor.otherAccountId}
                                  onChange={(e) => setEditor({ ...editor, otherAccountId: e.target.value })}
                                  placeholder="Escolha a conta"
                                  options={otherAccounts.map((a) => ({ value: a.id, label: accountLabel(a) }))}
                                />
                                <p className="text-[11px] text-[#72787D]">
                                  {isPersonalView(companies)
                                    ? 'Transferência entre as suas contas não é renda nem gasto.'
                                    : 'Aporte ou empréstimo entre as suas empresas também é transferência: não entra na DRE.'}
                                </p>
                              </div>
                            ) : (
                              <>
                                {item.amount < 0 && otherCompanyAccounts.length > 0 && (
                                  <div className="space-y-1 sm:col-span-2">
                                    <Label htmlFor={`owner-${item.id}`}>De quem é a despesa?</Label>
                                    <NativeSelect
                                      id={`owner-${item.id}`}
                                      value={editor.otherAccountId}
                                      // categorias, produtos e projetos são de cada empresa
                                      onChange={(e) => setEditor({ ...editor, otherAccountId: e.target.value, nature: '', categoryId: '', productId: '', projectId: '' })}
                                      options={[
                                        { value: '', label: `Desta empresa (${companyName(companyId)})` },
                                        ...otherCompanyAccounts.map((a) => ({ value: a.id, label: `De ${companyName(a.company_id)} · conta ${a.name}` })),
                                      ]}
                                    />
                                    {editor.otherAccountId && (
                                      <p className="text-[11px] text-[#72787D]">
                                        Registra uma transferência para essa conta e a despesa nela. O saldo dela não muda.
                                      </p>
                                    )}
                                  </div>
                                )}
                                {item.amount > 0 && (
                                  <label className="flex items-center gap-2 text-[13px] sm:col-span-2">
                                    <input
                                      type="checkbox"
                                      checked={editor.reversal}
                                      // as categorias mudam de lado: o que estava escolhido não vale mais
                                      onChange={(e) =>
                                        setEditor({ ...editor, reversal: e.target.checked, reversalOfId: '', nature: '', categoryId: '', productId: '', projectId: '', saveRule: false })
                                      }
                                    />
                                    É estorno de uma despesa
                                  </label>
                                )}
                                {editor.reversal && (
                                  <div className="space-y-1 sm:col-span-2">
                                    <Label htmlFor={`original-${item.id}`}>Despesa original (opcional)</Label>
                                    <NativeSelect
                                      id={`original-${item.id}`}
                                      value={editor.reversalOfId}
                                      onChange={(e) => {
                                        const expense = txById.get(e.target.value);
                                        const copied = expense ? inheritFrom(expense, categories) : null;
                                        setEditor({
                                          ...editor,
                                          reversalOfId: e.target.value,
                                          categoryId: copied ? (copied.category_id ?? '') : editor.categoryId,
                                          productId: copied?.product_service_id ?? '',
                                          projectId: copied?.project_id ?? '',
                                        });
                                      }}
                                      options={[
                                        { value: '', label: 'Não apontar a despesa' },
                                        ...reversalCandidates(
                                          { company_id: companyId, amount: item.amount, counterparty_name: item.counterparty_name, date: item.line_date },
                                          transactions
                                        ).map((t) => ({
                                          value: t.id,
                                          label: `${formatDateBR(t.payment_date ?? t.due_date)} · ${formatCurrencyBRL(t.amount)} · ${t.description}`,
                                        })),
                                      ]}
                                    />
                                  </div>
                                )}
                                {!isPersonalView(companies) && !editor.reversal && (
                                <div className="space-y-1 sm:col-span-2">
                                  <Label htmlFor={`nature-${item.id}`}>Entre empresa e sócios (opcional)</Label>
                                  <NativeSelect
                                    id={`nature-${item.id}`}
                                    value={editor.nature}
                                    onChange={(e) => {
                                      const nature = e.target.value as StatementNature | '';
                                      const categoryId = nature ? natureCategoryId(nature, ownerCompanyId, categories) ?? '' : '';
                                      setEditor({ ...editor, nature, categoryId });
                                    }}
                                    options={[
                                      { value: '', label: 'Não se aplica' },
                                      ...Object.entries(STATEMENT_NATURES)
                                        .filter(([, n]) => (item.amount > 0 ? n.direction === 'in' : n.direction === 'out'))
                                        .map(([value, n]) => ({ value, label: n.label })),
                                    ]}
                                  />
                                </div>
                                )}
                                <div className="space-y-1">
                                  <Label>Categoria</Label>
                                  <NativeSelect
                                    value={editor.categoryId}
                                    onChange={(e) => setEditor({ ...editor, nature: '', categoryId: e.target.value })}
                                    placeholder={editor.reversal ? 'Escolha a categoria da despesa' : 'Sem categoria'}
                                    options={(editor.reversal
                                      ? reversalCategories(categories, companyId, editor.categoryId || null)
                                      : leafCategories.filter((c) => (item.amount > 0 ? c.direction !== 'outflow' : c.direction !== 'inflow'))
                                    ).map((c) => ({ value: c.id, label: `${c.code} ${c.name}` }))}
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label>Produto/serviço</Label>
                                  <NativeSelect
                                    value={editor.productId}
                                    onChange={(e) => setEditor({ ...editor, productId: e.target.value })}
                                    placeholder="Nenhum"
                                    options={productsServices
                                      // o produto copiado da despesa aparece mesmo desativado
                                      .filter((p) => (p.is_active || p.id === editor.productId) && (p.company_id === ownerCompanyId || p.company_id === null))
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
                                      .filter((p) => p.company_id === ownerCompanyId && (p.status !== 'canceled' || p.id === editor.projectId))
                                      .map((p) => ({ value: p.id, label: p.name }))}
                                  />
                                </div>
                              </>
                            )}
                          </div>
                          {(editor.kind === 'create' || editor.kind === 'transfer') && (
                            <div className="space-y-2">
                              <label className="flex items-center gap-2 text-[13px]">
                                <input
                                  type="checkbox"
                                  checked={editor.saveRule}
                                  disabled={editor.kind === 'create' && (!editor.categoryId || editor.reversal)}
                                  onChange={(e) => setEditor({ ...editor, saveRule: e.target.checked })}
                                />
                                Salvar como regra para as próximas importações desta conta
                                {editor.kind === 'create' && editor.reversal ? (
                                  <span className="text-[11px] text-[#72787D]">(estorno não vira regra)</span>
                                ) : (
                                  editor.kind === 'create' && !editor.categoryId && <span className="text-[11px] text-[#72787D]">(escolha a categoria)</span>
                                )}
                              </label>
                              {editor.saveRule && (
                                <div className="space-y-1">
                                  <Label htmlFor={`rule-${item.id}`}>Quando a descrição contiver</Label>
                                  <Input id={`rule-${item.id}`} value={editor.ruleText} onChange={(e) => setEditor({ ...editor, ruleText: e.target.value })} />
                                  <p className="text-[11px] text-[#72787D]">
                                    Deixe só a parte que se repete. A regra guarda a categoria ou a conta, e não age quando já existe um lançamento parecido.
                                  </p>
                                </div>
                              )}
                            </div>
                          )}
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setEditor(null)}>
                              Cancelar
                            </Button>
                            <Button
                              size="sm"
                              disabled={
                                isBusy ||
                                (editor.kind === 'transfer' && !editor.otherAccountId) ||
                                (editor.kind === 'installment' && !editor.installmentId) ||
                                (editor.kind === 'cross' &&
                                  (!editor.otherAccountId || Boolean(CROSS_NATURES[editor.crossKind]) !== Boolean(editor.nature))) ||
                                (editor.kind === 'card_bill' &&
                                  (!editor.cardAccountId || billRemaining(item.amount) !== 0 || editor.parts.some((p) => !p.categoryId)))
                              }
                              onClick={() =>
                                void run(item.id, () => {
                                  if (editor.kind === 'installment') return payInstallment(item, editor.installmentId);
                                  if (editor.kind === 'cross') {
                                    return resolve(item, {
                                      kind: 'cross',
                                      crossKind: editor.crossKind,
                                      nature: editor.nature || undefined,
                                      categoryId: editor.categoryId || undefined,
                                      otherAccountId: editor.otherAccountId,
                                      description: editor.description,
                                    });
                                  }
                                  if (editor.kind === 'card_bill') {
                                    return resolve(item, {
                                      kind: 'card_bill',
                                      cardAccountId: editor.cardAccountId,
                                      competenceDate: editor.competenceDate,
                                      parts: editor.parts.map((p) => ({ categoryId: p.categoryId || null, amount: toDecimal(p.amount) })),
                                    });
                                  }
                                  return resolveAndRemember(item, editor);
                                })
                              }
                            >
                              {editor.kind === 'card_bill'
                                ? 'Registrar fatura'
                                : editor.kind === 'installment'
                                ? 'Dar baixa na parcela'
                                : editor.kind === 'transfer'
                                  ? 'Registrar transferência'
                                  : editor.kind === 'create' && editor.reversal
                                    ? 'Lançar como estorno'
                                    : `Lançar como ${item.amount > 0 ? 'receita' : 'despesa'} paga`}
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

        <ImportsCard
          imports={imports}
          lines={items}
          onUndone={async (result) => {
            setFeedback({
              tone: 'success',
              text: [
                'Importação desfeita.',
                result.deleted > 0 ? `${result.deleted} lançamento(s) apagado(s).` : '',
                result.kept > 0 ? `${result.kept} mantido(s) por serem usados em outra importação.` : '',
              ].filter(Boolean).join(' '),
            });
            setEditor(null);
            await Promise.all([load(accountId), onRefresh()]);
          }}
        />

        {sideRules.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Regras desta conta</CardTitle>
              <CardDescription>Aplicadas às linhas novas de cada importação.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 pt-0">
              {sideRules.map((r) => {
                const category = categories.find((c) => c.id === r.category_id);
                const other = accounts.find((a) => a.id === r.other_account_id);
                return (
                  <div key={r.id} className={cn('flex flex-wrap items-center justify-between gap-2 text-[13px]', !r.is_active && 'opacity-60')}>
                    <span className="min-w-0">
                      {r.direction === 'in' ? 'Entrada' : 'Saída'} com “{r.match_text}” →{' '}
                      {[category && `${category.code} ${category.name}`, other && `${category ? 'paga para' : 'transferência com'} ${accountLabel(other)}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(null, () => setStatementRuleActive(r.id, !r.is_active))}>
                      {r.is_active ? 'Desativar' : 'Reativar'}
                    </Button>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}
      </SandboxGate>
    </div>
  );
};
