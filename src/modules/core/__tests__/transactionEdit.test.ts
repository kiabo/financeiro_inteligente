/** Spec 008: editar a competência muda o mês na DRE. */
import { computeDreReport } from '../../health/healthEngine';
import { buildTransactionEdit } from '../transactionEdit';
import type { Category, Company, FinancialAccount, Transaction } from '../types';

interface TestResult {
  name: string;
  passed: boolean;
  details: string;
}

const COMPANY: Company = {
  id: 'comp-1', tenant_id: 't-1', group_id: null, legal_name: 'Empresa Teste Ltda', trade_name: null,
  cnpj: '11222333000181', tax_regime: null, analytical_token: 'EMP_01', is_active: true, created_at: '', updated_at: '',
};
const ACCOUNT = { id: 'acc-1', tenant_id: 't-1', company_id: 'comp-1' } as FinancialAccount;
const REVENUE: Category = {
  id: 'c-rev', tenant_id: 't-1', company_id: 'comp-1', parent_id: null, code: '1.1', name: 'Vendas',
  group_type: 'operational_revenue', direction: 'inflow', is_system: true, is_active: true, created_at: '', updated_at: '',
};

const TX: Transaction = {
  id: 'tx-1', tenant_id: 't-1', company_id: 'comp-1', account_id: 'acc-1', destination_account_id: null,
  category_id: 'c-rev', product_service_id: null, project_id: null, transaction_type: 'income', status: 'paid',
  description: 'Venda', counterparty_name: null, amount: 100, competence_date: '2026-11-10', due_date: '2026-11-10',
  payment_date: '2026-11-10', installment_group_id: null, installment_number: null, installment_total: null,
  is_recurring: false, recurrence_frequency: null, notes: null, created_at: '', updated_at: '',
};

const revenueOf = (tx: Transaction, startDate: string, endDate: string) =>
  computeDreReport({
    transactions: [tx], categories: [REVENUE], companies: [COMPANY], accounts: [ACCOUNT],
    activeContext: { scope: 'company', companyId: 'comp-1' }, regime: 'competence', startDate, endDate, compareStartDate: '2026-09-01', compareEndDate: '2026-09-30',
  }).grossRevenueCurrent;

export function runTransactionEditTests(): TestResult[] {
  const results: TestResult[] = [];
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      results.push({ name, passed: true, details: '' });
    } catch (err) {
      results.push({ name, passed: false, details: err instanceof Error ? err.message : String(err) });
    }
  };
  const expect = (got: unknown, want: unknown) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`esperava ${JSON.stringify(want)}, veio ${JSON.stringify(got)}`);
  };
  const rejects = (fn: () => unknown) => {
    try {
      fn();
    } catch {
      return;
    }
    throw new Error('devia recusar');
  };
  const base = { category_id: 'c-rev', competence_date: '2026-10-05', description: '  Venda de outubro  ' };

  check('mudar a competência leva o valor para o outro mês na DRE', () => {
    const edited = { ...TX, ...buildTransactionEdit(base) };
    expect(revenueOf(TX, '2026-11-01', '2026-11-30'), 100);
    expect(revenueOf(edited, '2026-11-01', '2026-11-30'), 0);
    expect(revenueOf(edited, '2026-10-01', '2026-10-31'), 100);
  });
  check('grava só categoria, competência e descrição; categoria vazia vira "sem categoria"', () => {
    const patch = buildTransactionEdit({ ...base, category_id: '', extra: 1 } as never);
    expect(patch, { category_id: null, competence_date: '2026-10-05', description: 'Venda de outubro' });
  });
  check('estorno: marca, vínculo, produto e projeto só vão quando informados (spec 014)', () => {
    const patch = buildTransactionEdit({ ...base, is_reversal: true, reversal_of_id: 'd', project_id: null });
    expect(patch, {
      category_id: 'c-rev', competence_date: '2026-10-05', description: 'Venda de outubro',
      is_reversal: true, reversal_of_id: 'd', project_id: null,
    });
  });
  check('recusa descrição curta e data inexistente', () => {
    rejects(() => buildTransactionEdit({ ...base, description: ' a ' }));
    rejects(() => buildTransactionEdit({ ...base, competence_date: '2026-02-30' }));
    rejects(() => buildTransactionEdit({ ...base, competence_date: '' }));
  });
  return results;
}
