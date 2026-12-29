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
      const copied = inheritFrom(tx('d', { product_service_id: 'p', project_id: 'j' }));
      assertEqual(`${copied.category_id},${copied.product_service_id},${copied.project_id}`, 'viagens,p,j', 'cópia');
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
  ];
  return runCases(cases);
}
