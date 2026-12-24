/**
 * Spec 012: dinheiro que passa entre empresa e Pessoal é declarado uma vez e vira lançamentos
 * nos dois lados, ligados por `cross_movement_id` (o banco exclui e corrige em conjunto).
 */
import type { NewTransaction } from '../integrations/reconciliationPlan';
import type { Category, Company, CrossKind, FinancialAccount } from './types';
import { isPersonal } from './workspaceSpace';

export const CROSS_KIND_LABELS: Record<CrossKind, string> = {
  prolabore: 'Pró-labore',
  profit_distribution: 'Distribuição de lucros',
  contribution: 'Aporte do titular na empresa',
  owner_loan: 'Empréstimo do titular à empresa',
  contribution_return: 'Devolução de aporte ao titular',
  loan_return: 'Devolução de empréstimo ao titular',
  company_paid_personal: 'A empresa pagou uma conta pessoal',
  owner_paid_company: 'O titular pagou uma despesa da empresa',
};

export type CrossNature = 'prolabore' | 'profit_distribution' | 'contribution' | 'owner_loan';

/** Como o dinheiro que foi para o outro lado é tratado, nos dois pagamentos "por conta". */
export const CROSS_NATURES: Partial<Record<CrossKind, readonly CrossNature[]>> = {
  company_paid_personal: ['prolabore', 'profit_distribution'],
  owner_paid_company: ['contribution', 'owner_loan'],
};

export interface CrossMovementInput {
  kind: CrossKind;
  amount: number; // sempre positivo
  date: string;
  description: string;
  companyAccount: FinancialAccount;
  personalAccount: FinancialAccount;
  companies: readonly Company[];
  categories: readonly Category[];
  nature?: CrossNature;
  /** Categoria da despesa paga, do lado de quem devia. */
  categoryId?: string;
  movementId?: string;
}

export type CrossTransaction = NewTransaction & {
  cross_movement_id: string;
  cross_kind: CrossKind;
  off_statement: boolean;
};

export function buildCrossMovement(input: CrossMovementInput): CrossTransaction[] {
  const { kind, companyAccount, personalAccount, categories, date } = input;
  const amount = Math.round(input.amount * 100) / 100;
  if (!(amount > 0)) throw new Error('Informe um valor maior que zero.');
  if (!date) throw new Error('Informe a data.');

  const isPersonalAccount = (account: FinancialAccount) => {
    const owner = input.companies.find((c) => c.id === account.company_id);
    if (!owner) throw new Error('Conta não encontrada.');
    return isPersonal(owner);
  };
  if (isPersonalAccount(companyAccount)) throw new Error('Escolha uma conta da empresa no lado da empresa.');
  if (!isPersonalAccount(personalAccount)) throw new Error('Escolha uma conta pessoal no lado Pessoal.');

  const natures = CROSS_NATURES[kind];
  if (natures && !(input.nature && natures.includes(input.nature))) throw new Error('Escolha como tratar o valor.');

  const fixed = (account: FinancialAccount, code: string): string => {
    const found = categories.find((c) => c.company_id === account.company_id && c.code === code);
    if (!found) throw new Error(`A categoria ${code} não existe neste cadastro.`);
    return found.id;
  };
  const chosen = (account: FinancialAccount): string => {
    const found = categories.find(
      (c) => c.id === input.categoryId && c.company_id === account.company_id && c.parent_id !== null && c.direction === 'outflow'
    );
    if (!found) throw new Error('Escolha a categoria da despesa.');
    return found.id;
  };

  const movementId = input.movementId ?? crypto.randomUUID();
  const description = input.description.trim() || CROSS_KIND_LABELS[kind];
  const entry = (
    account: FinancialAccount,
    type: 'income' | 'expense',
    categoryId: string,
    offStatement = false
  ): CrossTransaction => ({
    company_id: account.company_id,
    account_id: account.id,
    destination_account_id: null,
    category_id: categoryId,
    product_service_id: null,
    project_id: null,
    transaction_type: type,
    status: 'paid',
    description,
    counterparty_name: null,
    amount,
    competence_date: date,
    due_date: date,
    payment_date: date,
    notes: CROSS_KIND_LABELS[kind],
    cross_movement_id: movementId,
    cross_kind: kind,
    off_statement: offStatement,
  });
  const company = (type: 'income' | 'expense', code: string) => entry(companyAccount, type, fixed(companyAccount, code));
  const personal = (type: 'income' | 'expense', code: string) => entry(personalAccount, type, fixed(personalAccount, code));

  switch (kind) {
    case 'prolabore':
      return [company('expense', '4.1'), personal('income', '1.1')];
    case 'profit_distribution':
      return [company('expense', '7.3'), personal('income', '1.2')];
    case 'contribution':
    case 'owner_loan':
      return [company('income', '7.4'), personal('expense', '7.4')];
    case 'contribution_return':
    case 'loan_return':
      return [company('expense', '7.4'), personal('income', '7.4')];
    case 'company_paid_personal': {
      // O banco que se moveu é o da empresa; no Pessoal as duas pontas se anulam
      const prolabore = input.nature === 'prolabore';
      return [
        company('expense', prolabore ? '4.1' : '7.3'),
        entry(personalAccount, 'income', fixed(personalAccount, prolabore ? '1.1' : '1.2'), true),
        entry(personalAccount, 'expense', chosen(personalAccount), true),
      ];
    }
    case 'owner_paid_company':
      return [
        entry(companyAccount, 'income', fixed(companyAccount, '7.4'), true),
        entry(companyAccount, 'expense', chosen(companyAccount), true),
        personal('expense', '7.4'),
      ];
  }
}
