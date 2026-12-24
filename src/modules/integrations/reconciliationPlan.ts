/**
 * Spec 008: transforma a decisão do titular sobre uma linha do extrato nas ações que a função
 * `resolve_statement_line` (migration 0010) grava numa única transação.
 */
import type { Category, FinancialAccount, Transaction } from '../core/types';
import type { OperationType } from './operationTypes';

export interface StatementLineData {
  date: string;
  amount: number; // positivo = entrada
  description: string;
}

export type StatementDecision =
  | { kind: 'link'; transaction: Transaction; mode: 'confirm' | 'adjust_amount' | 'record_fee'; feeCategoryId: string | null }
  | { kind: 'create'; description: string; categoryId: string | null; productId: string | null; projectId: string | null }
  | { kind: 'transfer'; otherAccountId: string; description: string }
  | { kind: 'ignore' };

export interface NewTransaction {
  company_id: string;
  account_id: string;
  destination_account_id: string | null;
  category_id: string | null;
  product_service_id: string | null;
  project_id: string | null;
  transaction_type: Transaction['transaction_type'];
  status: 'paid';
  description: string;
  counterparty_name: string | null;
  amount: number;
  competence_date: string;
  due_date: string;
  payment_date: string;
  notes: string | null;
}

export type StatementActions =
  | { resolution: 'ignore' }
  | {
      resolution: 'apply';
      operation_type?: OperationType;
      create: NewTransaction[];
      link: Array<{ transaction_id: string; settle: boolean; amount?: number }>;
    };

const cents = (n: number) => Math.round(n * 100) / 100;

export function buildStatementActions(input: {
  line: StatementLineData;
  account: FinancialAccount;
  accounts: readonly FinancialAccount[];
  categories: readonly Category[];
  decision: StatementDecision;
}): StatementActions {
  const { line, account, decision } = input;
  if (decision.kind === 'ignore') return { resolution: 'ignore' };

  const amount = cents(Math.abs(line.amount));
  const describe = (text: string) => {
    const value = (text.trim() || line.description.trim()).slice(0, 240);
    return value.length >= 2 ? value : 'Lançamento do extrato';
  };
  const base = {
    destination_account_id: null,
    category_id: null,
    product_service_id: null,
    project_id: null,
    status: 'paid' as const,
    counterparty_name: null,
    amount,
    competence_date: line.date,
    due_date: line.date,
    payment_date: line.date,
    notes: null,
  };

  if (decision.kind === 'create') {
    return {
      resolution: 'apply',
      link: [],
      create: [
        {
          ...base,
          company_id: account.company_id,
          account_id: account.id,
          category_id: decision.categoryId,
          product_service_id: decision.productId,
          project_id: decision.projectId,
          transaction_type: line.amount > 0 ? 'income' : 'expense',
          description: describe(decision.description),
        },
      ],
    };
  }

  if (decision.kind === 'transfer') {
    const other = input.accounts.find((a) => a.id === decision.otherAccountId);
    if (!other || other.id === account.id) throw new Error('Escolha a outra conta da transferência.');
    const [from, to] = line.amount < 0 ? [account, other] : [other, account];
    return {
      resolution: 'apply',
      operation_type: 'transfer',
      link: [],
      create: [
        {
          ...base,
          company_id: from.company_id,
          account_id: from.id,
          destination_account_id: to.id,
          category_id: input.categories.find((c) => c.company_id === from.company_id && c.code === '7.1')?.id ?? null,
          transaction_type: 'transfer',
          description: describe(decision.description),
        },
      ],
    };
  }

  const { transaction, mode } = decision;
  // A segunda ponta de uma transferência já paga não muda a data gravada pela primeira
  const settle =
    transaction.status !== 'paid' ||
    (transaction.transaction_type !== 'transfer' && transaction.payment_date !== line.date);
  const adjust = mode === 'adjust_amount' && cents(Math.abs(amount - transaction.amount)) >= 0.01;
  const fee = mode === 'record_fee' ? cents(Math.abs(transaction.amount - amount)) : 0;

  return {
    resolution: 'apply',
    link: [{ transaction_id: transaction.id, settle, ...(adjust ? { amount } : {}) }],
    create:
      fee >= 0.01
        ? [
            {
              ...base,
              company_id: account.company_id,
              account_id: account.id,
              category_id: decision.feeCategoryId,
              product_service_id: transaction.product_service_id,
              project_id: transaction.project_id,
              transaction_type: 'expense',
              amount: fee,
              competence_date: transaction.competence_date,
              description: `Taxa/diferença conciliação: ${transaction.description}`.slice(0, 240),
            },
          ]
        : [],
  };
}
