/** Spec 012 (CA3): uma declaração produz os dois lados de cada linha da tabela do plano. */
import { assert, assertEqual, runCases } from '../../../../scripts/testHarness.ts';
import { computeDreReport } from '../../health/healthEngine.ts';
import {
  buildCrossMovement,
  crossEntryCount,
  removeWithSiblings,
  syncCrossSiblings,
  type CrossMovementInput,
} from '../crossMovements.ts';
import { computeAccountBalances, computePeriodMetrics, personalNonResultCategoryIds } from '../repository.ts';
import type { Category, Transaction } from '../types.ts';
import { mixedWorkspace, tx } from './fixtures/mixedWorkspace.ts';

export function runCrossMovementTests() {
  const { mixed } = mixedWorkspace();
  const base = mixed.categories[0]!;
  const cat = (company: 'emp' | 'pes', code: string, group: Category['group_type'], direction: Category['direction']): Category => ({
    ...base, id: `${company}-${code}`, company_id: company, parent_id: `${company}-root`, code, name: code, group_type: group, direction,
  });
  const categories = [
    cat('emp', '4.1', 'fixed_expense', 'outflow'),
    cat('emp', '5.1', 'variable_expense', 'outflow'),
    cat('emp', '7.3', 'financial_movement', 'neutral'),
    cat('emp', '7.4', 'financial_movement', 'neutral'),
    cat('pes', '1.1', 'operational_revenue', 'inflow'),
    cat('pes', '1.2', 'operational_revenue', 'inflow'),
    cat('pes', '4.1', 'fixed_expense', 'outflow'),
    cat('pes', '7.4', 'financial_movement', 'neutral'),
  ];
  const companyAccount = mixed.accounts.find((a) => a.company_id === 'emp')!;
  const personalAccount = mixed.accounts.find((a) => a.company_id === 'pes')!;

  const declare = (input: Partial<CrossMovementInput> & { kind: CrossMovementInput['kind'] }) =>
    buildCrossMovement({
      amount: 1000, date: '2026-12-10', description: 'Movimento', companyAccount, personalAccount,
      companies: mixed.companies, categories, movementId: 'mov-1', ...input,
    });

  const summary = (input: Parameters<typeof declare>[0]) =>
    declare(input).map((r) => `${r.company_id} ${r.transaction_type} ${r.category_id}${r.off_statement ? ' fora' : ''}`);

  /** Efeito na DRE da empresa, no resultado pessoal e nos dois saldos. */
  const effects = (input: Parameters<typeof declare>[0]) => {
    const list: Transaction[] = declare(input).map((r, i) => tx(`x${i}`, r.company_id, r.account_id, r));
    const dre = computeDreReport({
      transactions: list, categories, companies: mixed.companies, accounts: mixed.accounts,
      activeContext: { scope: 'company', companyId: 'emp' }, regime: 'competence',
      startDate: '2026-12-01', endDate: '2026-12-31', compareStartDate: '2026-11-01', compareEndDate: '2026-11-30',
    });
    const personal = mixed.companies.filter((c) => c.id === 'pes');
    const metrics = computePeriodMetrics(
      list, personal, [personalAccount], { scope: 'company', companyId: 'pes' }, 'cash', '2026-12-01', '2026-12-31', '2026-12-24',
      personalNonResultCategoryIds(personal, categories)
    );
    const balance = (accountId: string) =>
      computeAccountBalances(mixed.accounts, list, mixed.companies, { scope: 'account', accountId })
        .find((b) => b.account_id === accountId)!.current_balance;
    return [dre.netResultCurrent, metrics.periodResult, balance(companyAccount.id), balance(personalAccount.id)];
  };

  const rows: Array<[string, Parameters<typeof declare>[0], string[], number[]]> = [
    ['pró-labore', { kind: 'prolabore' }, ['emp expense emp-4.1', 'pes income pes-1.1'], [-1000, 1000, -1000, 1000]],
    ['distribuição de lucros', { kind: 'profit_distribution' }, ['emp expense emp-7.3', 'pes income pes-1.2'], [0, 1000, -1000, 1000]],
    ['aporte', { kind: 'contribution' }, ['emp income emp-7.4', 'pes expense pes-7.4'], [0, 0, 1000, -1000]],
    ['empréstimo do titular', { kind: 'owner_loan' }, ['emp income emp-7.4', 'pes expense pes-7.4'], [0, 0, 1000, -1000]],
    ['devolução de aporte', { kind: 'contribution_return' }, ['emp expense emp-7.4', 'pes income pes-7.4'], [0, 0, -1000, 1000]],
    ['devolução de empréstimo', { kind: 'loan_return' }, ['emp expense emp-7.4', 'pes income pes-7.4'], [0, 0, -1000, 1000]],
    [
      'empresa paga conta pessoal como pró-labore',
      { kind: 'company_paid_personal', nature: 'prolabore', categoryId: 'pes-4.1' },
      ['emp expense emp-4.1', 'pes income pes-1.1 fora', 'pes expense pes-4.1 fora'],
      [-1000, 0, -1000, 0],
    ],
    [
      'empresa paga conta pessoal como distribuição',
      { kind: 'company_paid_personal', nature: 'profit_distribution', categoryId: 'pes-4.1' },
      ['emp expense emp-7.3', 'pes income pes-1.2 fora', 'pes expense pes-4.1 fora'],
      [0, 0, -1000, 0],
    ],
    [
      'titular paga despesa da empresa',
      { kind: 'owner_paid_company', nature: 'owner_loan', categoryId: 'emp-5.1' },
      ['emp income emp-7.4 fora', 'emp expense emp-5.1 fora', 'pes expense pes-7.4'],
      [-1000, 0, 0, -1000],
    ],
  ];

  const cases: Array<[string, () => void]> = rows.map(([name, input, expected, numbers]) => [
    name,
    () => {
      assertEqual(summary(input).join(' | '), expected.join(' | '), 'lados');
      assertEqual(effects(input).join(' | '), numbers.join(' | '), 'DRE, resultado pessoal e saldos');
    },
  ]);

  cases.push(['todas as pontas levam o mesmo movimento, pagas', () => {
    const list = declare({ kind: 'company_paid_personal', nature: 'prolabore', categoryId: 'pes-4.1' });
    assert(list.every((r) => r.cross_movement_id === 'mov-1' && r.cross_kind === 'company_paid_personal' && r.status === 'paid' && r.payment_date === '2026-12-10'), 'campos');
  }]);

  cases.push(['recusa escolhas erradas', () => {
    const refused = (input: Parameters<typeof declare>[0]) => {
      try { declare(input); } catch { return true; }
      return false;
    };
    assert(refused({ kind: 'prolabore', amount: 0 }), 'valor zero');
    assert(refused({ kind: 'prolabore', companyAccount: personalAccount }), 'conta pessoal no lado da empresa');
    assert(refused({ kind: 'prolabore', personalAccount: companyAccount }), 'conta da empresa no lado pessoal');
    assert(refused({ kind: 'company_paid_personal', categoryId: 'pes-4.1' }), 'sem natureza');
    assert(refused({ kind: 'company_paid_personal', nature: 'owner_loan', categoryId: 'pes-4.1' }), 'natureza do outro caso');
    assert(refused({ kind: 'company_paid_personal', nature: 'prolabore', categoryId: 'emp-5.1' }), 'categoria do lado errado');
    assert(refused({ kind: 'owner_paid_company', nature: 'contribution' }), 'sem categoria');
  }]);

  cases.push(['demonstração local: corrigir vale para as pontas e excluir não deixa sobra', () => {
    const list: Transaction[] = declare({ kind: 'owner_paid_company', nature: 'contribution', categoryId: 'emp-5.1' })
      .map((r, i) => tx(`x${i}`, r.company_id, r.account_id, r));
    const bank = list[2]!;
    Object.assign(bank, { amount: 250, payment_date: '2026-12-12' });
    syncCrossSiblings(list, bank);
    assert(list.every((t) => t.amount === 250 && t.payment_date === '2026-12-12'), 'valor e data das pontas fora do extrato');
    assertEqual(removeWithSiblings(list, (t) => t.id === 'x0').length, 0, 'sobra');
    assertEqual(crossEntryCount('owner_paid_company'), 3, 'contagem');
  }]);

  return runCases(cases);
}
