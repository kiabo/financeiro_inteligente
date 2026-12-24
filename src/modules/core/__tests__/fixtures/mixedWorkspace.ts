/** Spec 012: um titular com uma empresa e um perfil Pessoal, para testar a separação. */
import type { WorkspaceCfoSource } from '../../../ai-cfo/cfoAgent.ts';
import type { AiInsight, Category, Company, FinancialAccount, Transaction, VaultEntry } from '../../types.ts';

export const PERSON_NAME = 'Titular Zeferino';
export const PERSON_CPF = '52998224725';

const at = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };

const company = (id: string, extra: Partial<Company>): Company => ({
  id, tenant_id: 't', group_id: null, legal_name: 'Alpha Ltda', trade_name: 'Alpha', cnpj: '12345678000190',
  tax_regime: null, analytical_token: 'EMP_01', is_active: true, ...at, ...extra,
});

const account = (id: string, companyId: string, token: string, name: string): FinancialAccount => ({
  id, tenant_id: 't', company_id: companyId, name, account_type: 'checking', institution_name: null, currency: 'BRL',
  last_four: null, analytical_token: token, is_active: true, opening_balance: 0, opening_balance_date: null, ...at,
});

const category = (id: string, companyId: string, code: string, group: Category['group_type']): Category => ({
  id, tenant_id: 't', company_id: companyId, parent_id: null, code, name: `Categoria ${code}`, group_type: group,
  direction: group === 'operational_revenue' ? 'inflow' : 'outflow', is_system: true, is_active: true, ...at,
});

export const tx = (id: string, companyId: string, accountId: string, extra: Partial<Transaction>): Transaction => ({
  id, tenant_id: 't', company_id: companyId, account_id: accountId, destination_account_id: null, category_id: null,
  product_service_id: null, project_id: null, transaction_type: 'expense', status: 'paid', description: 'Lançamento',
  counterparty_name: null, amount: 100, competence_date: '2026-12-10', due_date: '2026-12-10', payment_date: '2026-12-10',
  installment_group_id: null, installment_number: null, installment_total: null, is_recurring: false,
  recurrence_frequency: null, notes: null, ...at, ...extra,
});

const vaultEntry = (entityType: VaultEntry['entity_type'], entityId: string, token: string, label: string, sensitive: string | null): VaultEntry => ({
  id: `v-${entityId}`, tenant_id: 't', entity_type: entityType, entity_id: entityId, analytical_token: token, real_label: label,
  sensitive_identifier: sensitive, secondary_aliases: [label], is_archived: false, ...at,
});

function side(companyId: string, accountId: string, label: string) {
  return {
    debts: [{ id: `debt-${companyId}`, tenant_id: 't', company_id: companyId, account_id: accountId, title: `Empréstimo ${label}`, creditor_name: `Credor ${label}`, contract_code: null, debt_kind: 'loan' as const, amortization_system: 'price' as const, principal_amount: 1000, monthly_interest_rate_pct: 1, total_installments: 2, first_due_date: '2026-12-28', status: 'active' as const, creditor_token: companyId === 'emp' ? 'CRD_01' : 'CRD_02', notes: null, ...at }],
    debtInstallments: [{ id: `inst-${companyId}`, tenant_id: 't', debt_id: `debt-${companyId}`, installment_number: 1, due_date: '2026-12-28', principal_portion: 500, interest_portion: 10, total_amount: 510, remaining_balance: 500, status: 'pending' as const, paid_date: null, transaction_id: null, ...at }],
    taxObligations: [{ id: `tax-${companyId}`, tenant_id: 't', company_id: companyId, account_id: accountId, tax_name: `Imposto ${label}`, tax_type: 'other' as const, competence_month: '2026-12-01', due_date: '2026-12-30', revenue_base_amount: 0, estimated_rate_pct: 0, amount: 77, status: 'pending' as const, paid_date: null, is_recurring: false, guide_reference: null, transaction_id: null, notes: null, ...at }],
    projects: [{ id: `prj-${companyId}`, tenant_id: 't', company_id: companyId, name: `Projeto ${label}`, hypothesis: null, status: 'approved' as const, active_scenario: 'realistic' as const, planned_start_date: '2026-12-01', planned_end_date: '2027-03-01', initial_investment: 100, monthly_fixed_cost_allocation: 0, analytical_token: companyId === 'emp' ? 'PRJ_01' : 'PRJ_02', is_active: true, ...at }],
    projectForecastItems: [{ id: `fc-${companyId}`, tenant_id: 't', project_id: `prj-${companyId}`, scenario: 'realistic' as const, month_date: '2026-12-01', product_service_id: null, direction: 'revenue' as const, label: 'Receita', quantity: 1, unit_price: 10, unit_direct_cost: 0, payment_fee_pct: 0, tax_rate_pct: 0, gross_amount: 10, estimated_direct_cost_total: 0, estimated_deductions_total: 0, notes: null, ...at }],
  };
}

const insight = (id: string, scopeToken: string): AiInsight => ({
  id, tenant_id: 't', scope_type: 'company', scope_token: scopeToken, category: 'tax_alert', severity: 'critical', status: 'new',
  title_tokenized: 'Alerta', summary_tokenized: `Resumo de ${scopeToken}`, recommendation_tokenized: 'Rever.', related_tokens: [scopeToken],
  estimated_financial_impact: 1, impact_horizon_days: 45, confidence_pct: 80, provider_used: 'x', model_used: 'x', sanitized_context_snapshot: {}, ...at,
});

export function mixedWorkspace() {
  const emp = side('emp', 'acc-emp', 'Alpha');
  const pes = side('pes', 'acc-pes', 'Particular');

  const businessOnly: WorkspaceCfoSource = {
    groups: [],
    companies: [company('emp', {})],
    accounts: [account('acc-emp', 'emp', 'CTA_01', 'Conta Alpha')],
    categories: [category('rev', 'emp', '1.1', 'operational_revenue'), category('fix', 'emp', '4.1', 'fixed_expense')],
    productsServices: [{ id: 'prd', tenant_id: 't', company_id: null, group_id: null, name: 'Consultoria Alpha', item_type: 'service', offer_kind: 'service', sku_code: null, base_price: 100, estimated_direct_cost: 0, payment_fee_pct: 0, estimated_tax_pct: 0, description: null, analytical_token: 'SRV_01', is_active: true, ...at }],
    transactions: [
      tx('t1', 'emp', 'acc-emp', { transaction_type: 'income', category_id: 'rev', amount: 5000, description: 'Venda' }),
      tx('t2', 'emp', 'acc-emp', { category_id: 'fix', amount: 1200, description: 'Folha' }),
    ],
    ...emp,
    vault: [vaultEntry('company', 'emp', 'EMP_01', 'Alpha', '12345678000190')],
  };

  const mixed: WorkspaceCfoSource & { aiInsights: AiInsight[] } = {
    groups: [],
    companies: [...businessOnly.companies, company('pes', { kind: 'personal', legal_name: PERSON_NAME, trade_name: null, cnpj: null, cpf: PERSON_CPF, analytical_token: 'PES_01' })],
    accounts: [...businessOnly.accounts, account('acc-pes', 'pes', 'CTA_02', 'Conta Particular Zeferina')],
    categories: [...businessOnly.categories, category('p-rev', 'pes', '1.1', 'operational_revenue'), category('p-fix', 'pes', '4.1', 'fixed_expense')],
    productsServices: businessOnly.productsServices,
    transactions: [
      ...businessOnly.transactions,
      tx('p1', 'pes', 'acc-pes', { transaction_type: 'income', category_id: 'p-rev', amount: 9000, description: 'Salário do Zeferino', counterparty_name: 'Padaria Quintela' }),
      tx('p2', 'pes', 'acc-pes', { category_id: 'p-fix', amount: 800, description: 'Aluguel Rua das Acácias', status: 'pending', payment_date: null, due_date: '2026-12-24' }),
    ],
    projects: [...emp.projects, ...pes.projects],
    projectForecastItems: [...emp.projectForecastItems, ...pes.projectForecastItems],
    debts: [...emp.debts, ...pes.debts],
    debtInstallments: [...emp.debtInstallments, ...pes.debtInstallments],
    taxObligations: [...emp.taxObligations, ...pes.taxObligations],
    vault: [...businessOnly.vault, vaultEntry('company', 'pes', 'PES_01', PERSON_NAME, PERSON_CPF)],
    aiInsights: [insight('i1', 'EMP_01'), insight('i2', 'PES_01')],
  };

  return { mixed, businessOnly };
}
