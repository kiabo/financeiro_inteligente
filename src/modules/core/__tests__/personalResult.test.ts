import { assertEqual, runCases } from '../../../../scripts/testHarness.ts';
import { computePeriodMetrics, personalNonResultCategoryIds } from '../repository.ts';
import { splitWorkspace } from '../workspaceSpace.ts';
import { planRuleActions, type StatementRule } from '../../integrations/statementRules.ts';
import { mixedWorkspace } from './fixtures/mixedWorkspace.ts';

export function runPersonalResultTests() {
  const cases: [string, () => void][] = [];
  const record = (name: string, fn: () => void) => cases.push([name, fn]);
  {
    const view = splitWorkspace(mixedWorkspace().mixed, 'personal');
    const profile = view.companies[0]!;
    const account = view.accounts[0]!;
    const base = view.transactions[0]!;
    const movement = { ...view.categories[0]!, id: 'p-mov', code: '7.4', group_type: 'financial_movement' as const };
    view.categories.push(movement);
    const tx = (id: string, type: 'income' | 'expense', amount: number, categoryId: string | null) => ({
      ...base, id, transaction_type: type, amount, category_id: categoryId, status: 'paid' as const,
      account_id: account.id, destination_account_id: null,
      competence_date: '2026-12-10', due_date: '2026-12-10', payment_date: '2026-12-10',
    });
    const list = [tx('a', 'income', 1000, null), tx('b', 'expense', 300, null), tx('c', 'expense', 500, movement.id)];

    record('resultado pessoal ignora a movimentação financeira, o saldo não', () => {
      const excluded = personalNonResultCategoryIds(view.companies, view.categories);
      const m = computePeriodMetrics(list, view.companies, view.accounts, { scope: 'company', companyId: profile.id }, 'cash', '2026-12-01', '2026-12-31', '2026-12-24', excluded);
      assertEqual(m.periodResult, 700, 'resultado');
      assertEqual(m.outflows, 800, 'saídas de caixa');
      assertEqual(m.projectedBalance - m.previousBalance, 200, 'saldo segue o caixa');
    });

    record('nas empresas nada é excluído', () => {
      const business = splitWorkspace(mixedWorkspace().mixed, 'business');
      assertEqual(personalNonResultCategoryIds(business.companies, business.categories).size, 0, 'conjunto');
    });

    record('regra criada nas empresas não age no Pessoal', () => {
      const business = splitWorkspace(mixedWorkspace().mixed, 'business');
      const rule: StatementRule = {
        id: 'r1', account_id: null, direction: 'out', match_text: 'mercado', operation_type: 'other' as never,
        category_id: business.categories[0]!.id, other_account_id: null, is_active: true,
      };
      const actions = planRuleActions({
        line: { date: '2026-12-10', description: 'Mercado Central', amount: -50 } as never,
        hasSuggestion: false, rules: [rule], account, accounts: view.accounts, categories: view.categories,
      });
      assertEqual(actions, null, 'sem ação');
    });
  }
  return runCases(cases);
}
