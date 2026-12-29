import { assert, assertEqual, runCases, type TestCase } from '../../../../scripts/testHarness.ts';
import {
  inheritFrom,
  isReversal,
  resultEntry,
  reversalCandidates,
  reversalCategories,
  validateReversal,
} from '../reversal.ts';
import type { Category, CategoryGroupType, Transaction } from '../types.ts';
import { computeDreReport, computeWinnersAndLosers, revenueTaxBase } from '../../health/healthEngine.ts';
import { calculateProjectFeasibility } from '../../projects/projectCalculator.ts';
import { computeAccountBalances, computePeriodMetrics } from '../repository.ts';
import { splitWorkspace } from '../workspaceSpace.ts';
import { mixedWorkspace, tx as row } from './fixtures/mixedWorkspace.ts';

const category = (id: string, group: CategoryGroupType, extra: Partial<Category> = {}): Category => ({
  id, tenant_id: 't', company_id: 'c1', parent_id: 'root', code: id, name: id, group_type: group,
  direction: 'outflow', is_system: true, is_active: true, created_at: '', updated_at: '', ...extra,
});

const tx = (id: string, extra: Partial<Transaction> = {}): Transaction => ({
  id, tenant_id: 't', company_id: 'c1', account_id: 'a1', destination_account_id: null, category_id: 'viagens',
  product_service_id: null, project_id: null, transaction_type: 'expense', status: 'paid', description: id,
  counterparty_name: null, amount: 23.2, competence_date: '2026-12-09', due_date: '2026-12-09',
  payment_date: '2026-12-09', installment_group_id: null, installment_number: null, installment_total: null,
  is_recurring: false, recurrence_frequency: null, notes: null, created_at: '', updated_at: '', ...extra,
});

/** Empresa com uma venda de 5.000, a compra de 23,20 e a devolução dela (marcada ou não como estorno). */
function scenario(marked: boolean) {
  const view = splitWorkspace(mixedWorkspace().mixed, 'business');
  const company = view.companies[0]!;
  const account = view.accounts.find((a) => a.company_id === company.id)!;
  const fix = view.categories.find((c) => c.group_type === 'fixed_expense')!;
  const project = view.projects[0]!;
  const tags = { category_id: fix.id, product_service_id: 'prd', project_id: project.id, amount: 23.2 };
  const sale = row('venda', company.id, account.id, { transaction_type: 'income', category_id: 'rev', amount: 5000 });
  const purchase = row('compra', company.id, account.id, tags);
  const back = row('volta', company.id, account.id, {
    ...tags, transaction_type: 'income', is_reversal: marked, reversal_of_id: marked ? 'compra' : null,
    category_id: marked ? fix.id : null,
  });
  return { view, company, account, fix, project, sale, purchase, back, list: [sale, purchase, back] };
}

const context = (companyId: string) => ({ scope: 'company' as const, companyId });

function dre(s: ReturnType<typeof scenario>, list: Transaction[], regime: 'cash' | 'competence') {
  const report = computeDreReport({
    transactions: list, categories: s.view.categories, companies: s.view.companies, accounts: s.view.accounts,
    activeContext: context(s.company.id), regime, startDate: '2026-12-01', endDate: '2026-12-31',
    compareStartDate: '2026-11-01', compareEndDate: '2026-11-30',
  });
  const expenses = report.lines.find((l) => l.id === 'operating_expenses')!;
  return { gross: report.grossRevenueCurrent, net: report.netResultCurrent, expenses: expenses.currentAmount };
}

const period = (s: ReturnType<typeof scenario>, list: Transaction[]) =>
  computePeriodMetrics(list, s.view.companies, s.view.accounts, context(s.company.id), 'cash', '2026-12-01', '2026-12-31', '2026-12-28');

export function runReversalTests() {
  const cases: TestCase[] = [
    ['estorno oferece só categorias de despesa, e mantém a já escolhida (CA1)', () => {
      const all = [
        category('raiz', 'variable_expense', { parent_id: null }),
        category('viagens', 'variable_expense'),
        category('imposto', 'tax_deduction'),
        category('juros', 'financial_expense'),
        category('venda', 'operational_revenue'),
        category('rendimento', 'financial_income'),
        category('transferencia', 'financial_movement'),
        category('velha', 'fixed_expense', { is_active: false }),
        category('outra', 'fixed_expense', { company_id: 'c2' }),
      ];
      assertEqual(reversalCategories(all, 'c1').map((c) => c.id).join(), 'viagens,imposto,juros', 'lista');
      assertEqual(reversalCategories(all, 'c1', 'velha').map((c) => c.id).join(), 'viagens,imposto,juros,velha', 'mantida');
    }],

    ['no resultado, o estorno é despesa negativa; a entrada comum não muda (CA9)', () => {
      const back = tx('e', { transaction_type: 'income', is_reversal: true });
      assert(isReversal(back), 'é estorno');
      assertEqual(resultEntry(back).type, 'expense', 'tipo');
      assertEqual(resultEntry(back).amount, -23.2, 'valor');
      const sale = tx('v', { transaction_type: 'income' });
      assertEqual(resultEntry(sale).type, 'income', 'entrada comum');
      assertEqual(resultEntry(sale).amount, 23.2, 'valor da entrada comum');
    }],

    ['despesas candidatas: mesmo valor, depois mesmo favorecido, depois a mais recente', () => {
      const list = [
        tx('recente', { amount: 90, payment_date: '2026-12-09' }),
        tx('favorecido', { amount: 80, counterparty_name: '99 Tecnologia LTDA', payment_date: '2026-12-02' }),
        tx('valor', { payment_date: '2026-12-01' }),
        tx('antiga', { amount: 70, payment_date: '2026-11-01' }),
        tx('depois', { payment_date: '2026-12-20' }),
        tx('cancelada', { status: 'canceled' }),
        tx('entrada', { transaction_type: 'income' }),
        tx('outra-empresa', { company_id: 'c2' }),
      ];
      const found = reversalCandidates(
        { company_id: 'c1', amount: 23.2, counterparty_name: '99 tecnologia ltda', date: '2026-12-10' },
        list
      );
      assertEqual(found.map((t) => t.id).join(), 'valor,favorecido,recente,antiga', 'ordem');
    }],

    ['escolher a despesa copia categoria, produto e projeto (CA7)', () => {
      const categories = [category('viagens', 'variable_expense'), category('aplicacao', 'financial_movement')];
      const copied = inheritFrom(tx('d', { product_service_id: 'p', project_id: 'j' }), categories);
      assertEqual(`${copied.category_id},${copied.product_service_id},${copied.project_id}`, 'viagens,p,j', 'cópia');
      assertEqual(inheritFrom(tx('d', { category_id: 'aplicacao' }), categories).category_id, null, 'movimentação não é copiada');
    }],

    ['estornos não passam do valor da despesa; cancelados e o próprio não contam (CA8)', () => {
      const original = tx('d', { amount: 23.2 });
      const list = [
        original,
        tx('r1', { transaction_type: 'income', is_reversal: true, reversal_of_id: 'd', amount: 10 }),
        tx('r2', { transaction_type: 'income', is_reversal: true, reversal_of_id: 'd', amount: 23.2, status: 'canceled' }),
      ];
      const entry = { company_id: 'c1', amount: 13.2, category_id: 'viagens' };
      assertEqual(validateReversal(entry, original, list), null, 'fecha o valor em centavos');
      assert(validateReversal({ ...entry, amount: 13.21 }, original, list)?.includes('passa do valor'), 'um centavo a mais');
      assertEqual(validateReversal({ ...entry, id: 'r1', amount: 23.2 }, original, list), null, 'o próprio não conta');
    }],

    ['estorno exige categoria e uma despesa válida', () => {
      const entry = { company_id: 'c1', amount: 5, category_id: 'viagens' };
      assert(validateReversal({ ...entry, category_id: null }, null, [])?.includes('categoria'), 'sem categoria');
      assertEqual(validateReversal(entry, null, []), null, 'sem vínculo');
      for (const wrong of [{ company_id: 'c2' }, { status: 'canceled' as const }, { transaction_type: 'income' as const }]) {
        assert(validateReversal(entry, tx('d', wrong), [])?.includes('precisa ser uma saída'), JSON.stringify(wrong));
      }
    }],
    ['DRE: compra e devolução somam zero, e a Receita Bruta não inclui a devolução (CA2, CA3)', () => {
      const s = scenario(true);
      for (const regime of ['cash', 'competence'] as const) {
        const d = dre(s, s.list, regime);
        assertEqual(d.expenses, 0, `despesas (${regime})`);
        assertEqual(d.gross, 5000, `receita bruta (${regime})`);
        assertEqual(d.net, 5000, `resultado (${regime})`);
      }
      assertEqual(dre(s, scenario(false).list, 'cash').gross, 5023.2, 'sem a marca, somava na receita');
    }],

    ['período só com estorno: a categoria fica negativa', () => {
      const s = scenario(true);
      assertEqual(dre(s, [s.back], 'cash').expenses, -23.2, 'despesas');
      assertEqual(period(s, [s.back]).outflows, -23.2, 'saídas');
    }],

    ['cartões: o estorno abate as Saídas; resultado e saldo não mudam (CA4, CA11)', () => {
      const s = scenario(true);
      const [marked, plain] = [period(s, s.list), period(s, scenario(false).list)];
      assertEqual(marked.inflows, 5000, 'entradas');
      assertEqual(marked.outflows, 0, 'saídas');
      assertEqual(marked.periodResult, plain.periodResult, 'resultado');
      assertEqual(marked.projectedBalance, plain.projectedBalance, 'saldo projetado');
      const balance = (list: Transaction[]) =>
        computeAccountBalances(s.view.accounts, list, s.view.companies, context(s.company.id))[0]!.current_balance;
      assertEqual(balance(s.list), balance(scenario(false).list), 'saldo da conta');
    }],

    ['rankings, projeto e base de imposto não contam o estorno como receita (CA10)', () => {
      const s = scenario(true);
      const rankings = computeWinnersAndLosers({
        transactions: s.list, categories: s.view.categories, productsServices: s.view.productsServices,
        projects: s.view.projects, companies: s.view.companies, accounts: s.view.accounts,
        activeContext: context(s.company.id), startDate: '2026-12-01', endDate: '2026-12-31',
      });
      assertEqual(rankings.companies[0]!.revenue, 5000, 'receita da empresa');
      assertEqual(rankings.companies[0]!.operatingExpenses, 0, 'despesas da empresa');
      assertEqual(rankings.products[0]!.revenue, 0, 'receita do produto');
      assertEqual(rankings.products[0]!.directCosts, 0, 'custo do produto');
      assertEqual(rankings.projects[0]!.realizedRevenue, 0, 'receita do projeto');
      assertEqual(rankings.projects[0]!.realizedCosts, 0, 'custo do projeto');
      const feasibility = calculateProjectFeasibility({
        project: s.project, forecastItems: [], transactions: s.list, companyCashBeforeProject: 0, todayISO: '2026-12-28',
      });
      assertEqual(feasibility.realizedRevenueTotal, 0, 'receita realizada');
      assertEqual(feasibility.realizedOutflowsTotal, 0, 'saída realizada');
      assertEqual(revenueTaxBase(s.list, s.company.id, '2026-12-01', '2026-12-31'), 5000, 'base de imposto');
    }],
  ];
  return runCases(cases);
}
