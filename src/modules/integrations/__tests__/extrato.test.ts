/** Spec 008, Parte 2: tipos de operação, linhas do extrato e decisões que viram lançamentos. */
import {
  computeAccountBalances,
  createCompany,
  createDebtWithSchedule,
  createFinancialAccount,
  fetchWorkspaceSnapshot,
  payDebtInstallment,
} from '../../core/repository';
import type { Category, Company, FinancialAccount, Transaction } from '../../core/types';
import { buildAnonymizedCfoContext } from '../../ai-cfo/aiContextBuilder';
import { computeDreReport } from '../../health/healthEngine';
import { OPERATION_TYPES, suggestOperationType } from '../operationTypes';
import { matchStatementLines, parseOFX, suggestSumMatches } from '../reconciliationEngine';
import { buildStatementActions, installmentSurcharge, natureCategoryId, STATEMENT_NATURES, type StatementActions, paymentSourceOf } from '../reconciliationPlan';
import { balanceDifference, selectNewLines, splitByStartDate } from '../statementLines';
import { CREATED_BY_RULE, planLineRules, planRuleActions, ruleCandidates, type StatementRule } from '../statementRules';

interface TestResult {
  name: string;
  passed: boolean;
  details: string;
}

const company = (id: string, token: string): Company => ({
  id, tenant_id: 't', group_id: null, legal_name: id, trade_name: null, cnpj: '11222333000181',
  tax_regime: null, analytical_token: token, is_active: true, created_at: '', updated_at: '',
});
const account = (id: string, companyId: string, opening = 0): FinancialAccount => ({
  id, tenant_id: 't', company_id: companyId, name: id, account_type: 'checking', institution_name: null, currency: 'BRL',
  last_four: null, analytical_token: id, is_active: true, opening_balance: opening, opening_balance_date: '2026-12-01',
  created_at: '', updated_at: '',
});
const category = (companyId: string, code: string, group: Category['group_type'], direction: Category['direction']): Category => ({
  id: `${companyId}-${code}`, tenant_id: 't', company_id: companyId, parent_id: null, code, name: code,
  group_type: group, direction, is_system: true, is_active: true, created_at: '', updated_at: '',
});

const COMPANIES = [company('e1', 'EMP_01'), company('e2', 'EMP_02')];
const ASAAS = account('asaas', 'e1', 1000);
const C6 = account('c6', 'e2', 500);
const ACCOUNTS = [ASAAS, C6];
const CATEGORIES = [
  category('e1', '1.1', 'operational_revenue', 'inflow'),
  category('e1', '2.2', 'tax_deduction', 'outflow'),
  category('e1', '4.1', 'fixed_expense', 'outflow'),
  category('e1', '7.1', 'financial_movement', 'neutral'),
  category('e1', '7.2', 'financial_movement', 'neutral'),
  category('e1', '7.3', 'financial_movement', 'outflow'),
  category('e2', '4.2', 'fixed_expense', 'outflow'),
];

const tx = (over: Partial<Transaction>): Transaction => ({
  id: 'x', tenant_id: 't', company_id: 'e1', account_id: 'asaas', destination_account_id: null, category_id: null,
  product_service_id: null, project_id: null, transaction_type: 'expense', status: 'paid', description: 'Teste',
  counterparty_name: null, amount: 0, competence_date: '2026-12-10', due_date: '2026-12-10', payment_date: '2026-12-10',
  installment_group_id: null, installment_number: null, installment_total: null, is_recurring: false,
  recurrence_frequency: null, notes: null, created_at: '', updated_at: '', ...over,
});

/** Imita `resolve_statement_line` (0010) em memória, para conferir o efeito no saldo e na DRE. */
function apply(transactions: Transaction[], lineDate: string, actions: StatementActions): Transaction[] {
  if (actions.resolution === 'ignore') return transactions;
  const next = transactions.map((t) => {
    const link = actions.link.find((l) => l.transaction_id === t.id);
    if (!link) return t;
    return {
      ...t,
      ...(link.settle ? { status: 'paid' as const, payment_date: lineDate } : {}),
      ...(link.amount === undefined ? {} : { amount: link.amount }),
    };
  });
  return [...next, ...actions.create.map((c, i) => tx({ ...c, id: `novo-${transactions.length + i}` }))];
}

const balance = (transactions: Transaction[], id: string) =>
  computeAccountBalances(ACCOUNTS, transactions, COMPANIES, { scope: 'account', accountId: id })[0]?.current_balance;

const dre = (transactions: Transaction[]) =>
  computeDreReport({
    transactions, categories: CATEGORIES, companies: COMPANIES, accounts: ACCOUNTS,
    activeContext: { scope: 'all_independent' }, regime: 'competence', startDate: '2026-12-01', endDate: '2026-12-31',
    compareStartDate: '2026-11-01', compareEndDate: '2026-11-30',
  }).netResultCurrent;

const line = (amount: number, date = '2026-12-10', description = 'PIX ENVIADO', fitId: string | null = null) => ({
  index: 0, date, amount, description, fitId,
});

export async function runExtratoTests(): Promise<TestResult[]> {
  const results: TestResult[] = [];
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      results.push({ name, passed: true, details: '' });
    } catch (err) {
      results.push({ name, passed: false, details: err instanceof Error ? err.message : String(err) });
    }
  };
  const expect = (got: unknown, want: unknown, what = '') => {
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what} esperava ${JSON.stringify(want)}, veio ${JSON.stringify(got)}`);
  };

  check('lista única de tipos e sugestão pelo texto e sinal (CA1)', () => {
    expect(Object.keys(OPERATION_TYPES).length, 14);
    expect(suggestOperationType('TARIFA MENSALIDADE', -10), 'account_fee');
    expect(suggestOperationType('Taxa de boleto', -1.99), 'fee');
    expect(suggestOperationType('PIX ENVIADO FULANO', -10), 'pix_sent');
    expect(suggestOperationType('Cobrança recebida', 10), 'charge_receipt');
    expect(suggestOperationType('Rendimento aplicação', 1), 'yield');
    expect(suggestOperationType('APLICACAO CDB', -100), 'investment');
    expect(suggestOperationType('xyz', -1), 'other');
  });

  check('reimportar o mesmo extrato ou um período sobreposto não repete linhas (CA3)', () => {
    const tarifa = line(-5, '2026-12-03', 'Tarifa');
    const first = selectNewLines([tarifa, tarifa, line(-7, '2026-12-04', 'Outra')], []);
    expect(first.fresh.length, 3, 'duas linhas iguais no mesmo dia são duas:');
    const stored = first.fresh.map((l) => ({ line_key: l.lineKey, line_date: l.date, amount: l.amount, description: l.description, fit_id: l.fitId }));
    const again = selectNewLines([tarifa, tarifa, tarifa, line(-7, '2026-12-04', 'Outra'), line(-9, '2026-12-05', 'Nova')], stored);
    expect(again.fresh.map((l) => l.amount), [-5, -9]);
    expect(again.skipped, 3);
  });

  check('linhas gravadas antes da 0010 (sem chave) também não se repetem (CA3)', () => {
    const legacy = [
      { line_key: null, line_date: '2026-12-03', amount: -5, description: 'Tarifa', fit_id: null },
      { line_key: null, line_date: '2026-12-02', amount: 9, description: 'A', fit_id: 'F1' },
    ];
    const out = selectNewLines([line(-5, '2026-12-03', '  TARIFA '), line(9, '2026-12-02', 'outro texto', 'F1')], legacy);
    expect(out.fresh.length, 0);
    expect(new Set(out.fresh.map((l) => l.lineKey)).size, 0);
  });

  check('linhas anteriores à data de início da conta ficam de fora (CA9)', () => {
    const { kept, ignored } = splitByStartDate([line(1, '2026-11-30'), line(2, '2026-12-01')], '2026-12-01');
    expect([kept.length, ignored], [1, 1]);
    expect(splitByStartDate([line(1, '2020-01-01')], null).ignored, 0);
  });

  check('saldo do OFX é lido e comparado com o do sistema na mesma data (CA9)', () => {
    const parsed = parseOFX(
      '<OFX><BANKTRANLIST><STMTTRN><DTPOSTED>20261210<TRNAMT>-30.00<FITID>1<MEMO>x</STMTTRN></BANKTRANLIST>' +
        '<LEDGERBAL><BALAMT>970,00<DTASOF>20261215</LEDGERBAL></OFX>'
    );
    expect(parsed.sourceBalance, { amount: 970, date: '2026-12-15' });
    const txs = [tx({ amount: 30 }), tx({ id: 'y', amount: 100, payment_date: '2026-12-20', due_date: '2026-12-20' })];
    expect(balanceDifference(ASAAS, txs, parsed.sourceBalance!), { system: 970, source: 970, difference: 0 });
  });

  check('transferência é um lançamento só, muda os dois saldos e não entra na DRE (CA4)', () => {
    const out = buildStatementActions({ line: line(-300), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'transfer', otherAccountId: 'c6', description: 'Para o C6' } });
    const after = apply([], '2026-12-10', out);
    expect(after.length, 1);
    expect([after[0]?.account_id, after[0]?.destination_account_id, after[0]?.category_id], ['asaas', 'c6', 'e1-7.1']);
    expect([balance(after, 'asaas'), balance(after, 'c6'), dre(after)], [700, 800, 0]);

    // O extrato da outra conta casa com a mesma transferência e não muda nada
    const [match] = matchStatementLines([line(300, '2026-12-11', 'TED RECEBIDA')], after, 'c6');
    expect([match?.status, match?.transactionId], ['exact_match', 'novo-0']);
    const second = buildStatementActions({ line: line(300, '2026-12-11'), account: C6, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'link', transaction: after[0]!, mode: 'confirm', feeCategoryId: null } });
    const final = apply(after, '2026-12-11', second);
    expect([final.length, final[0]?.payment_date, balance(final, 'c6')], [1, '2026-12-10', 800]);
  });

  check('entrada marcada como transferência usa a outra conta como origem (CA4)', () => {
    const out = buildStatementActions({ line: line(200), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'transfer', otherAccountId: 'c6', description: '' } });
    const [t] = apply([], '2026-12-10', out);
    expect([t?.company_id, t?.account_id, t?.destination_account_id, t?.description], ['e2', 'c6', 'asaas', 'PIX ENVIADO']);
  });

  check('ligar a um lançamento existente dá baixa e não cria outro (CA2)', () => {
    const pending = tx({ id: 'p', transaction_type: 'income', status: 'pending', amount: 100, payment_date: null, category_id: 'e1-1.1' });
    const out = buildStatementActions({ line: line(97), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'link', transaction: pending, mode: 'record_fee', feeCategoryId: 'e1-2.2' } });
    const after = apply([pending], '2026-12-10', out);
    expect([after.length, after[0]?.status, balance(after, 'asaas'), dre(after)], [2, 'paid', 1097, 97]);
    const adjusted = apply([pending], '2026-12-10', buildStatementActions({ line: line(97), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'link', transaction: pending, mode: 'adjust_amount', feeCategoryId: null } }));
    expect([adjusted.length, adjusted[0]?.amount], [1, 97]);
  });

  check('criar usa a data do extrato como competência; ignorar não cria nada (CA5)', () => {
    const out = buildStatementActions({ line: line(-40, '2026-12-09'), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'create', description: 'Compra', categoryId: null, productId: null, projectId: null } });
    const [t] = apply([], '2026-12-09', out);
    expect([t?.transaction_type, t?.status, t?.amount, t?.competence_date, t?.payment_date], ['expense', 'paid', 40, '2026-12-09', '2026-12-09']);
    expect(apply([], '2026-12-09', buildStatementActions({ line: line(-40), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'ignore' } })), []);
  });

  check('transferência exige outra conta', () => {
    let refused = false;
    try {
      buildStatementActions({ line: line(-1), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'transfer', otherAccountId: 'asaas', description: '' } });
    } catch {
      refused = true;
    }
    expect(refused, true);
  });

  const create = (amount: number, over: { categoryId?: string | null; otherAccountId?: string }) =>
    buildStatementActions({ line: line(amount), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'create', description: 'x', categoryId: null, productId: null, projectId: null, ...over } });
  const dreOf = (transactions: Transaction[], companyId: string) =>
    computeDreReport({
      transactions, categories: CATEGORIES, companies: COMPANIES, accounts: ACCOUNTS,
      activeContext: { scope: 'company', companyId }, regime: 'competence', startDate: '2026-12-01', endDate: '2026-12-31',
      compareStartDate: '2026-11-01', compareEndDate: '2026-11-30',
    }).netResultCurrent;

  check('estorno pelo extrato grava a marca e o vínculo, e não soma na receita (spec 014, CA5, CA6)', () => {
    const decision = { kind: 'create' as const, description: 'Devolução', categoryId: 'e1-4.1', productId: null, projectId: null, reversal: { originalId: 'd' } };
    const out = buildStatementActions({ line: line(40), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision });
    const created = out.resolution === 'apply' ? out.create[0]! : null;
    expect([created?.transaction_type, created?.is_reversal, created?.reversal_of_id], ['income', true, 'd']);
    const purchase = tx({ id: 'd', amount: 40, category_id: 'e1-4.1' });
    expect(dreOf(apply([purchase], '2026-12-10', out), 'e1'), 0);
    expect('is_reversal' in (create(40, {}) as { create: object[] }).create[0]!, false, 'entrada comum');
  });
  check('estorno em linha de saída é recusado (spec 014, CA8)', () => {
    let refused = '';
    try {
      buildStatementActions({ line: line(-40), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'create', description: 'x', categoryId: 'e1-4.1', productId: null, projectId: null, reversal: { originalId: null } } });
    } catch (err) {
      refused = (err as Error).message;
    }
    expect(refused, 'Só uma entrada pode ser estorno de uma despesa.');
  });

  check('pró-labore e participação nos lucros entram na DRE; distribuição e empréstimo recebido não (CA6)', () => {
    const effect = (id: keyof typeof STATEMENT_NATURES) => {
      const amount = STATEMENT_NATURES[id].direction === 'in' ? 100 : -100;
      const after = apply([], '2026-12-10', create(amount, { categoryId: natureCategoryId(id, 'e1', CATEGORIES) }));
      return [dre(after), balance(after, 'asaas')];
    };
    expect(effect('prolabore'), [-100, 900], 'pró-labore');
    expect(effect('profit_sharing'), [-100, 900], 'participação');
    expect(effect('profit_distribution'), [0, 900], 'distribuição');
    expect(effect('loan_received'), [0, 1100], 'empréstimo');
    expect(natureCategoryId('profit_distribution', 'e2', CATEGORIES), null);
  });

  check('uma empresa paga despesa de outra: a despesa fica na empresa dona e a conta dela não muda (CA6)', () => {
    const after = apply([], '2026-12-10', create(-80, { otherAccountId: 'c6', categoryId: 'e2-4.2' }));
    expect(after.map((t) => [t.transaction_type, t.company_id, t.account_id, t.destination_account_id]), [
      ['transfer', 'e1', 'asaas', 'c6'],
      ['expense', 'e2', 'c6', null],
    ]);
    expect([balance(after, 'asaas'), balance(after, 'c6')], [920, 500]);
    expect([dreOf(after, 'e1'), dreOf(after, 'e2')], [0, -80]);
    // Nenhuma das duas pontas está no extrato da conta que não pagou: não podem ser sugeridas lá
    const matches = matchStatementLines([line(80), { ...line(-80), index: 1 }], after, 'c6');
    expect(matches.map((m) => m.status), ['unmatched', 'unmatched']);
    expect(matchStatementLines([line(-80)], after, 'asaas')[0]?.transactionId, 'novo-0');
  });

  check('despesa de outra empresa só vale para saída e conta de outra empresa', () => {
    const refused = (fn: () => unknown) => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };
    expect(refused(() => create(80, { otherAccountId: 'c6' })), true, 'entrada:');
    expect(refused(() => create(-80, { otherAccountId: 'asaas' })), true, 'mesma empresa:');
  });

  const CARD = { ...account('cartao', 'e1'), account_type: 'credit_card' as const };
  const INVEST = { ...account('cdb', 'e1', 2000), account_type: 'investment' as const };
  const cardCategories = [...CATEGORIES, category('e1', '5.1', 'variable_expense', 'outflow'), category('e1', '8.2', 'financial_expense', 'outflow')];
  const cardAccounts = [ASAAS, INVEST, CARD];
  const bill = (from: FinancialAccount, amount: number, parts: Array<{ categoryId: string | null; amount: number }>, cardAccountId = 'cartao') =>
    buildStatementActions({ line: line(amount), account: from, accounts: cardAccounts, categories: cardCategories, decision: { kind: 'card_bill', cardAccountId, competenceDate: '2026-12-08', parts } });

  check('fatura em categorias, paga pela conta ou pela garantia: cartão zerado e despesa uma vez (CA7)', () => {
    for (const [from, opening] of [[ASAAS, 1000], [INVEST, 2000]] as const) {
      const after = apply([], '2026-12-10', bill(from, -300, [{ categoryId: 'e1-5.1', amount: 280.1 }, { categoryId: 'e1-8.2', amount: 19.9 }]));
      const balances = computeAccountBalances(cardAccounts, after, COMPANIES, { scope: 'all_independent' });
      const of = (id: string) => balances.find((b) => b.account_id === id)?.current_balance;
      expect([after.length, of(from.id), of('cartao')], [3, opening - 300, 0], from.id);
      expect([after[1]?.account_id, after[1]?.competence_date, after[1]?.payment_date], ['cartao', '2026-12-08', '2026-12-08']);
      const report = computeDreReport({
        transactions: after, categories: cardCategories, companies: COMPANIES, accounts: cardAccounts,
        activeContext: { scope: 'all_independent' }, regime: 'competence', startDate: '2026-12-01', endDate: '2026-12-31',
        compareStartDate: '2026-11-01', compareEndDate: '2026-11-30',
      });
      expect(report.netResultCurrent, -300);
    }
  });

  check('fatura: a soma das categorias tem de fechar com a linha e a conta tem de ser um cartão', () => {
    const refused = (fn: () => unknown) => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };
    expect(refused(() => bill(ASAAS, -300, [{ categoryId: 'e1-5.1', amount: 299.99 }])), true, 'soma:');
    expect(refused(() => bill(ASAAS, 300, [{ categoryId: 'e1-5.1', amount: 300 }])), true, 'entrada:');
    expect(refused(() => bill(ASAAS, -300, [{ categoryId: null, amount: 300 }])), true, 'sem categoria:');
    expect(refused(() => bill(ASAAS, -300, [{ categoryId: 'e1-5.1', amount: 300 }], 'cdb')), true, 'não é cartão:');
  });

  check('uma linha é sugerida como a soma de vários lançamentos e não cria outro (spec, regra 3; CA2)', () => {
    const open = (id: string, amount: number, over: Partial<Transaction> = {}) =>
      tx({ id, amount, transaction_type: 'income', status: 'pending', payment_date: null, ...over });
    const txs = [open('a', 100.1), open('b', 200.2), open('c', 55), open('longe', 44.7, { due_date: '2026-11-01' }), tx({ id: 'saida', amount: 44.7 })];
    const lines = [line(300.3, '2026-12-11', 'DEPOSITO')];
    const single = matchStatementLines(lines, txs, 'asaas');
    expect(suggestSumMatches(lines, single, txs, 'asaas').get(0), ['a', 'b']);
    expect(suggestSumMatches(lines, single, txs, 'asaas', new Set(['a'])).size, 0, 'já ligado:');
    expect(suggestSumMatches([line(400, '2026-12-11')], [single[0]!], txs, 'asaas').size, 0, 'nada fecha:');

    const out = buildStatementActions({ line: lines[0]!, account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES, decision: { kind: 'link_many', transactions: [txs[0]!, txs[1]!] } });
    const after = apply(txs, '2026-12-11', out);
    expect([after.length, after[0]?.status, after[1]?.payment_date], [5, 'paid', '2026-12-11']);
  });

  check('dois lançamentos não entram em duas somas', () => {
    const txs = [tx({ id: 'a', amount: 10 }), tx({ id: 'b', amount: 20 })];
    const lines = [line(-30), { ...line(-30), index: 1 }];
    const out = suggestSumMatches(lines, matchStatementLines(lines, txs, 'asaas'), txs, 'asaas');
    expect([out.size, out.get(0)], [1, ['a', 'b']]);
  });

  const rule = (over: Partial<StatementRule>): StatementRule => ({
    id: 'r', account_id: 'asaas', direction: 'out', match_text: 'tarifa', operation_type: 'account_fee',
    category_id: 'e1-4.1', other_account_id: null, is_active: true, ...over,
  });
  const byRule = (description: string, amount: number, rules: StatementRule[], hasSuggestion = false) =>
    planRuleActions({ line: line(amount, '2026-12-10', description), hasSuggestion, rules, account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES });

  check('regra cria o lançamento marcado, mas nunca quando há sugestão de um existente (CA2)', () => {
    const out = byRule('TARIFA  Mensalidade', -12, [rule({})]);
    const [t] = apply([], '2026-12-10', out!);
    expect([t?.category_id, t?.amount, t?.notes], ['e1-4.1', 12, CREATED_BY_RULE]);
    expect(byRule('TARIFA Mensalidade', -12, [rule({})], true), null);
  });

  check('regra respeita conta, sentido, desativação e prefere o texto mais específico', () => {
    expect(byRule('tarifa', 12, [rule({})]), null, 'sentido:');
    expect(byRule('tarifa', -12, [rule({ is_active: false })]), null, 'desativada:');
    expect(byRule('tarifa', -12, [rule({ account_id: 'c6' })]), null, 'outra conta:');
    const out = byRule('PIX para CDB Próprio', -50, [rule({ match_text: 'pix', operation_type: 'pix_sent' }), rule({ match_text: 'pix para cdb', category_id: null, other_account_id: 'c6', operation_type: 'transfer' })]);
    const [t] = apply([], '2026-12-10', out!);
    expect([t?.transaction_type, t?.destination_account_id], ['transfer', 'c6']);
  });

  check('regra não aplica categoria desativada e volta a valer quando reativada (spec 013, CA7)', () => {
    const run = (is_active: boolean) =>
      planRuleActions({
        line: line(-12, '2026-12-10', 'tarifa'), hasSuggestion: false, rules: [rule({})], account: ASAAS, accounts: ACCOUNTS,
        categories: CATEGORIES.map((c) => (c.id === 'e1-4.1' ? { ...c, is_active } : c)),
      });
    expect(run(false), null);
    const active = run(true);
    expect(active?.resolution === 'apply' && active.create[0]?.category_id, 'e1-4.1');
  });

  check('regra de despesa de outra empresa mantém as duas marcas (CA6)', () => {
    const out = byRule('tarifa', -12, [rule({ category_id: 'e2-4.2', other_account_id: 'c6' })]);
    const after = apply([], '2026-12-10', out!);
    expect(after.length, 2);
    expect(after.every((t) => t.notes?.includes(CREATED_BY_RULE)), true);
    expect(matchStatementLines([line(-12)], after, 'c6')[0]?.status, 'unmatched');
  });

  check('linhas já gravadas pela API: a regra resolve a transferência, sem tocar em linha com cobrança ou sugestão (spec 009)', () => {
    const stored = (over: Partial<Parameters<typeof ruleCandidates>[0][number]>) => ({
      import_id: 'imp', line_index: 0, line_date: '2026-12-10', amount: -50, description: 'Transação via Pix com chave para CDB Próprio',
      resolution: 'pending' as const, payment_ref: null, ...over,
    });
    const candidates = ruleCandidates(
      [
        stored({}),
        stored({ line_index: 1, payment_ref: 'pay_1' }),
        stored({ line_index: 2, resolution: 'created' }),
        stored({ line_index: 3, import_id: 'outra' }),
        stored({ line_index: 4, amount: -77 }),
      ],
      'imp'
    );
    expect(candidates.map((l) => l.index), [0, 4]);
    const out = planLineRules({
      lines: candidates,
      transactions: [tx({ id: 'manual', amount: 77, payment_date: '2026-12-10' })],
      linked: new Set<string>(),
      rules: [rule({ match_text: 'cdb', category_id: null, other_account_id: 'c6', operation_type: 'transfer' })],
      account: ASAAS,
      accounts: ACCOUNTS,
      categories: CATEGORIES,
    });
    expect(out.map((o) => o.index), [0], 'a linha com lançamento parecido fica na fila:');
    const [t] = apply([], '2026-12-10', out[0]!.actions!);
    expect([t?.transaction_type, t?.destination_account_id], ['transfer', 'c6']);
  });

  check('favorecido da linha vai para o lançamento criado, à mão ou por regra (spec 009)', () => {
    const withName = { ...line(-90), counterparty: 'Favorecido Exemplo' };
    const manual = buildStatementActions({
      line: withName, account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES,
      decision: { kind: 'create', description: 'Serviço', categoryId: 'e1-4.1', productId: null, projectId: null },
    });
    const byRuleOut = planRuleActions({ line: { ...withName, description: 'tarifa' }, hasSuggestion: false, rules: [rule({})], account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES });
    for (const out of [manual, byRuleOut!]) {
      expect(out.resolution === 'apply' && out.create[0]?.counterparty_name, 'Favorecido Exemplo');
    }
  });

  check('estorno de cobrança conhecida: despesa com a chave da cobrança, para o webhook não repetir (spec 009)', () => {
    const out = buildStatementActions({
      line: line(-100, '2026-12-10', 'Estorno de cobrança'), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES,
      decision: { kind: 'refund', paymentRef: 'pay_1', description: 'Consultoria', counterparty: 'Cliente Exemplo', productId: 'prd', projectId: null },
    });
    if (out.resolution !== 'apply') throw new Error('deveria aplicar');
    const [row] = out.create;
    expect(
      [out.operation_type, row?.transaction_type, row?.amount, row?.description, row?.counterparty_name, row?.product_service_id, row?.external_source, row?.external_ref, row?.external_role],
      ['refund', 'expense', 100, 'Estorno Asaas: Consultoria', 'Cliente Exemplo', 'prd', 'asaas', 'pay_1', 'refund']
    );
    let refused = false;
    try {
      buildStatementActions({
        line: line(100), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES,
        decision: { kind: 'refund', paymentRef: 'pay_1', description: 'x', counterparty: null, productId: null, projectId: null },
      });
    } catch {
      refused = true;
    }
    expect(refused, true, 'entrada não é estorno:');
  });

  check('estorno de venda do Mercado Pago usa a origem da linha; a do Asaas continua igual (spec 011)', () => {
    expect([paymentSourceOf('mercadopago:123:refund:9'), paymentSourceOf('asaas:ftn_1'), paymentSourceOf('sicoob:x'), paymentSourceOf(null)], ['mercadopago', 'asaas', null, null]);
    const out = buildStatementActions({
      line: line(-40, '2026-12-10', 'Estorno: Venda'), account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES,
      decision: { kind: 'refund', source: 'mercadopago', paymentRef: '123', description: 'Venda', counterparty: null, productId: null, projectId: null },
    });
    if (out.resolution !== 'apply') throw new Error('deveria aplicar');
    const [row] = out.create;
    expect([row?.description, row?.external_source, row?.external_ref, row?.external_role], ['Estorno Mercado Pago: Venda', 'mercadopago', '123', 'refund']);
  });

  check('nomes e documentos que vêm no extrato não entram no contexto de IA (CA11)', () => {
    const text = 'PIX ENVIADO JOAQUIM PEREIRA QUEIROZ 123.456.789-09';
    const rules: StatementRule[] = [{ id: 'r', account_id: 'asaas', direction: 'out', match_text: 'joaquim pereira', operation_type: 'pix_sent', category_id: 'e1-4.1', other_account_id: null, is_active: true }];
    const after = apply([], '2026-12-10', byRule(text, -90, rules)!);
    expect(after[0]?.description, text, 'o lançamento guarda o texto:');
    const { serializedJson } = buildAnonymizedCfoContext({
      groups: [], companies: COMPANIES, accounts: ACCOUNTS, categories: CATEGORIES, productsServices: [], projects: [],
      projectForecastItems: [], transactions: after, debts: [], debtInstallments: [], taxObligations: [], vault: [],
      activeContext: { scope: 'all_independent' }, todayISO: '2026-12-20', referenceMonth: '2026-12',
    });
    expect(serializedJson.includes('EMP_01'), true, 'contexto montado:');
    expect(/joaquim|queiroz|123\.456\.789|pix enviado/i.test(serializedJson), false, 'vazamento:');
  });

  check('favorecido e texto do extrato por API não entram no contexto de IA (spec 009, CA12)', () => {
    const out = buildStatementActions({
      line: { ...line(-90, '2026-12-10', 'Transação via Pix com chave para Joaquim Pereira Queiroz'), counterparty: 'Joaquim Pereira Queiroz' },
      account: ASAAS, accounts: ACCOUNTS, categories: CATEGORIES,
      decision: { kind: 'create', description: '', categoryId: 'e1-4.1', productId: null, projectId: null },
    });
    const after = apply([], '2026-12-10', out);
    const { serializedJson } = buildAnonymizedCfoContext({
      groups: [], companies: COMPANIES, accounts: ACCOUNTS, categories: CATEGORIES, productsServices: [], projects: [],
      projectForecastItems: [], transactions: after, debts: [], debtInstallments: [], taxObligations: [], vault: [],
      activeContext: { scope: 'all_independent' }, todayISO: '2026-12-20', referenceMonth: '2026-12',
    });
    expect(serializedJson.includes('EMP_01'), true, 'contexto montado:');
    expect(/joaquim|queiroz|via pix/i.test(serializedJson), false, 'vazamento:');
  });

  await (async () => {
    const name = 'parcela de empréstimo: só os juros e encargos entram na DRE e o saldo sai uma vez (CA8)';
    const memory = new Map<string, string>();
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    try {
      const comp = await createCompany('t', 'a@teste.local', { legal_name: 'Teste', cnpj: '11222333000181', group_id: null });
      const acc = await createFinancialAccount('t', 'a@teste.local', { company_id: comp.id, name: 'Conta', account_type: 'checking', opening_balance: 5000, opening_balance_date: '2026-12-01' });
      const { installments } = await createDebtWithSchedule('t', 'a@teste.local', {
        company_id: comp.id, account_id: acc.id, title: 'Giro', creditor_name: 'Banco', debt_kind: 'loan', amortization_system: 'price',
        principal_amount: 1200, monthly_interest_rate_pct: 2, total_installments: 12, first_due_date: '2026-12-10',
      });
      const inst = installments[0]!;
      const paid = line(-(inst.total_amount + 5));
      const before = await fetchWorkspaceSnapshot('t', 'a@teste.local');
      const extra = installmentSurcharge({ line: paid, installment: inst, account: acc, categories: before.categories });
      const ids = await payDebtInstallment('t', 'a@teste.local', { installmentId: inst.id, accountId: acc.id, paymentDate: paid.date });
      const snap = await fetchWorkspaceSnapshot('t', 'a@teste.local');
      expect(ids.length, 2, 'juros e principal:');
      const all = apply(snap.transactions, paid.date, { resolution: 'apply', link: ids.map((id) => ({ transaction_id: id, settle: false })), create: extra });
      const cents = (n: number) => Math.round(n * 100) / 100;
      const report = computeDreReport({
        transactions: all, categories: snap.categories, companies: snap.companies, accounts: snap.accounts,
        activeContext: { scope: 'all_independent' }, regime: 'competence', startDate: '2026-12-01', endDate: '2026-12-31',
        compareStartDate: '2026-11-01', compareEndDate: '2026-11-30',
      });
      expect(report.netResultCurrent, cents(-(inst.interest_portion + 5)), 'DRE:');
      expect(computeAccountBalances(snap.accounts, all, snap.companies, { scope: 'account', accountId: acc.id })[0]?.current_balance, cents(5000 + paid.amount), 'saldo:');
      let refused = false;
      try {
        installmentSurcharge({ line: line(-1), installment: inst, account: acc, categories: snap.categories });
      } catch {
        refused = true;
      }
      expect(refused, true, 'valor menor que a parcela:');
      results.push({ name, passed: true, details: '' });
    } catch (err) {
      results.push({ name, passed: false, details: err instanceof Error ? err.message : String(err) });
    } finally {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  })();

  return results;
}
