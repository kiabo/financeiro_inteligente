/**
 * Spec 008: transforma a decisão do titular sobre uma linha do extrato nas ações que a função
 * `resolve_statement_line` (migration 0010) grava numa única transação.
 */
import { buildCrossMovement, crossKindsForLine, type CrossNature } from '../core/crossMovements';
import type { Category, Company, CrossKind, FinancialAccount, Transaction } from '../core/types';
import { isPersonal } from '../core/workspaceSpace';
import type { OperationType } from './operationTypes';
import { PAID_BY_OTHER_COMPANY } from './reconciliationEngine';

export interface StatementLineData {
  date: string;
  amount: number; // positivo = entrada
  description: string;
  /** Spec 009: quem recebeu, quando o extrato do provedor informa */
  counterparty?: string | null;
}

/** Provedores cujas linhas de extrato apontam para uma cobrança lançada */
export type PaymentSource = 'asaas' | 'mercadopago';
const PAYMENT_SOURCE_NAMES: Record<PaymentSource, string> = { asaas: 'Asaas', mercadopago: 'Mercado Pago' };

/** A origem vem do começo da chave da linha (`asaas:…`, `mercadopago:…`). */
export function paymentSourceOf(lineKey: string | null | undefined): PaymentSource | null {
  const prefix = (lineKey ?? '').split(':')[0];
  return prefix === 'asaas' || prefix === 'mercadopago' ? prefix : null;
}

export type StatementDecision =
  | { kind: 'link'; transaction: Transaction; mode: 'confirm' | 'adjust_amount' | 'record_fee'; feeCategoryId: string | null }
  /** `otherAccountId`: a despesa é de outra empresa; é a conta dela que recebe o dinheiro e paga. */
  | { kind: 'link_many'; transactions: readonly Transaction[] }
  /** `reversal` (spec 014): a entrada devolve uma despesa; `originalId` aponta qual, quando o titular diz. */
  | { kind: 'create'; description: string; categoryId: string | null; productId: string | null; projectId: string | null; otherAccountId?: string; reversal?: { originalId: string | null } }
  | { kind: 'transfer'; otherAccountId: string; description: string }
  /** Spec 012: a linha é dinheiro entre empresa e Pessoal; `otherAccountId` é a conta do outro lado. */
  | { kind: 'cross'; crossKind: CrossKind; nature?: CrossNature; categoryId?: string; otherAccountId: string; description: string }
  /** Pagamento (ou desconto da garantia) de uma fatura ainda não lançada, dividida em categorias. */
  | { kind: 'card_bill'; cardAccountId: string; competenceDate: string; parts: Array<{ categoryId: string | null; amount: number }> }
  /** Spec 009: estorno de uma cobrança conhecida; grava a chave dela para o webhook não repetir (`source`: Asaas, se omitido). */
  | { kind: 'refund'; source?: PaymentSource; paymentRef: string; description: string; counterparty: string | null; productId: string | null; projectId: string | null }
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
  external_source?: PaymentSource;
  external_ref?: string;
  external_role?: 'refund';
  is_reversal?: boolean;
  reversal_of_id?: string | null;
}

export type StatementActions =
  | { resolution: 'ignore' }
  | {
      resolution: 'apply';
      operation_type?: OperationType;
      create: NewTransaction[];
      link: Array<{ transaction_id: string; settle: boolean; amount?: number }>;
    };

/** Spec 008 (CA6): escolhas entre empresas e sócios que são só um lançamento na categoria certa. */
export const STATEMENT_NATURES = {
  prolabore: { label: 'Pró-labore', code: '4.1', direction: 'out' },
  profit_sharing: { label: 'Participação nos lucros a funcionários', code: '4.1', direction: 'out' },
  profit_distribution: { label: 'Distribuição de lucros aos sócios', code: '7.3', direction: 'out' },
  loan_received: { label: 'Empréstimo recebido', code: '7.2', direction: 'in' },
} as const;

export type StatementNature = keyof typeof STATEMENT_NATURES;

export function natureCategoryId(nature: StatementNature, companyId: string, categories: readonly Category[]): string | null {
  const { code } = STATEMENT_NATURES[nature];
  return categories.find((c) => c.company_id === companyId && c.code === code)?.id ?? null;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Spec 008 (CA8): a baixa da parcela cria principal e juros; o que o banco cobrou a mais vira
 * encargo. Chamar antes da baixa: recusa a linha que não paga a parcela inteira.
 */
export function installmentSurcharge(input: {
  line: StatementLineData;
  installment: { total_amount: number };
  account: FinancialAccount;
  categories: readonly Category[];
}): NewTransaction[] {
  const { line, account } = input;
  const extra = cents(-line.amount - input.installment.total_amount);
  if (line.amount >= 0 || extra < 0) throw new Error('O valor da linha é menor que o da parcela escolhida.');
  if (extra < 0.01) return [];
  return [
    {
      company_id: account.company_id,
      account_id: account.id,
      destination_account_id: null,
      category_id: input.categories.find((c) => c.company_id === account.company_id && c.code === '8.2')?.id ?? null,
      product_service_id: null,
      project_id: null,
      transaction_type: 'expense',
      status: 'paid',
      description: 'Encargos da parcela de empréstimo',
      counterparty_name: null,
      amount: extra,
      competence_date: line.date,
      due_date: line.date,
      payment_date: line.date,
      notes: null,
    },
  ];
}

export function buildStatementActions(input: {
  line: StatementLineData;
  account: FinancialAccount;
  accounts: readonly FinancialAccount[];
  categories: readonly Category[];
  decision: StatementDecision;
  /** Cadastros dos dois lados; só o movimento entre empresa e Pessoal precisa. */
  both?: { companies: readonly Company[]; accounts: readonly FinancialAccount[]; categories: readonly Category[] };
}): StatementActions {
  const { line, account, decision } = input;
  if (decision.kind === 'ignore') return { resolution: 'ignore' };

  // A segunda ponta de uma transferência já paga não muda a data gravada pela primeira
  const needsSettle = (t: Transaction) =>
    t.status !== 'paid' || (t.transaction_type !== 'transfer' && t.payment_date !== line.date);

  if (decision.kind === 'link_many') {
    return {
      resolution: 'apply',
      create: [],
      link: decision.transactions.map((t) => ({ transaction_id: t.id, settle: needsSettle(t) })),
    };
  }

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

  const transfer = (from: FinancialAccount, to: FinancialAccount, description: string): NewTransaction => ({
    ...base,
    company_id: from.company_id,
    account_id: from.id,
    destination_account_id: to.id,
    category_id: input.categories.find((c) => c.company_id === from.company_id && c.code === '7.1')?.id ?? null,
    transaction_type: 'transfer',
    description: describe(description),
  });

  if (decision.kind === 'create') {
    if (decision.reversal && (line.amount <= 0 || decision.otherAccountId)) {
      throw new Error('Só uma entrada pode ser estorno de uma despesa.');
    }
    const entry: NewTransaction = {
      ...base,
      company_id: account.company_id,
      account_id: account.id,
      category_id: decision.categoryId,
      product_service_id: decision.productId,
      project_id: decision.projectId,
      transaction_type: line.amount > 0 ? 'income' : 'expense',
      description: describe(decision.description),
      counterparty_name: line.counterparty ?? null,
      ...(decision.reversal ? { is_reversal: true, reversal_of_id: decision.reversal.originalId } : {}),
    };
    if (!decision.otherAccountId) return { resolution: 'apply', link: [], create: [entry] };

    const owner = input.accounts.find((a) => a.id === decision.otherAccountId);
    if (line.amount >= 0 || !owner || owner.company_id === account.company_id) {
      throw new Error('Escolha uma conta da empresa dona da despesa.');
    }
    // O dinheiro passa pela conta da outra empresa: ela termina igual e a despesa fica na DRE dela
    return {
      resolution: 'apply',
      link: [],
      create: [
        { ...transfer(account, owner, decision.description), notes: PAID_BY_OTHER_COMPANY },
        { ...entry, company_id: owner.company_id, account_id: owner.id, notes: PAID_BY_OTHER_COMPANY },
      ],
    };
  }

  if (decision.kind === 'cross') {
    const both = input.both;
    const other = both?.accounts.find((a) => a.id === decision.otherAccountId);
    if (!both || !other) throw new Error('Escolha a conta do outro lado.');
    const owner = both.companies.find((c) => c.id === account.company_id);
    const side = owner && isPersonal(owner) ? 'personal' : 'business';
    if (!crossKindsForLine(side, line.amount).includes(decision.crossKind)) {
      throw new Error('Esse tipo de movimento não combina com esta linha.');
    }
    return {
      resolution: 'apply',
      link: [],
      create: buildCrossMovement({
        kind: decision.crossKind,
        amount,
        date: line.date,
        description: describe(decision.description),
        companyAccount: side === 'business' ? account : other,
        personalAccount: side === 'personal' ? account : other,
        companies: both.companies,
        categories: both.categories,
        nature: decision.nature,
        categoryId: decision.categoryId,
      }),
    };
  }

  if (decision.kind === 'card_bill') {
    const card = input.accounts.find((a) => a.id === decision.cardAccountId);
    if (!card || card.id === account.id || card.account_type !== 'credit_card') throw new Error('Escolha a conta do cartão.');
    if (line.amount >= 0) throw new Error('A fatura é paga por uma saída.');
    if (decision.parts.some((p) => !p.categoryId || !(p.amount > 0))) throw new Error('Informe categoria e valor em cada parte da fatura.');
    if (cents(decision.parts.reduce((sum, p) => sum + p.amount, 0)) !== amount) {
      throw new Error('A soma das categorias precisa ser igual ao valor da linha.');
    }
    const date = decision.competenceDate || line.date;
    return {
      resolution: 'apply',
      link: [],
      create: [
        transfer(account, card, 'Pagamento da fatura do cartão'),
        ...decision.parts.map((p) => ({
          ...base,
          company_id: card.company_id,
          account_id: card.id,
          category_id: p.categoryId,
          transaction_type: 'expense' as const,
          description: 'Fatura do cartão',
          amount: cents(p.amount),
          competence_date: date,
          due_date: date,
          payment_date: date,
        })),
      ],
    };
  }

  if (decision.kind === 'refund') {
    if (line.amount >= 0) throw new Error('O estorno é uma saída.');
    return {
      resolution: 'apply',
      operation_type: 'refund',
      link: [],
      create: [
        {
          ...base,
          company_id: account.company_id,
          account_id: account.id,
          // Mesma regra do webhook: sem categoria; o titular ajusta em Lançamentos
          category_id: null,
          product_service_id: decision.productId,
          project_id: decision.projectId,
          transaction_type: 'expense',
          description: describe(`Estorno ${PAYMENT_SOURCE_NAMES[decision.source ?? 'asaas']}: ${decision.description}`),
          counterparty_name: decision.counterparty,
          external_source: decision.source ?? 'asaas',
          external_ref: decision.paymentRef,
          external_role: 'refund',
        },
      ],
    };
  }

  if (decision.kind === 'transfer') {
    const other = input.accounts.find((a) => a.id === decision.otherAccountId);
    if (!other || other.id === account.id) throw new Error('Escolha a outra conta da transferência.');
    const [from, to] = line.amount < 0 ? [account, other] : [other, account];
    return { resolution: 'apply', operation_type: 'transfer', link: [], create: [transfer(from, to, decision.description)] };
  }

  const { transaction, mode } = decision;
  const settle = needsSettle(transaction);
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
