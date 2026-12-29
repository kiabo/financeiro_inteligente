/**
 * Spec 014: a devolução de um pagamento é uma entrada marcada como estorno, na categoria da despesa que anula.
 * No saldo e no extrato ela é uma entrada comum; no resultado, é uma despesa de valor negativo.
 * Funções puras; não importar `repository.ts` (ele usa este arquivo).
 */
import type { Category, CategoryGroupType, Transaction, TransactionType } from './types';

export const EXPENSE_GROUPS: ReadonlySet<CategoryGroupType> = new Set<CategoryGroupType>([
  'tax_deduction',
  'direct_cost',
  'fixed_expense',
  'variable_expense',
  'capex',
  'financial_expense',
]);

export const isReversal = (tx: Pick<Transaction, 'transaction_type' | 'is_reversal'>): boolean =>
  tx.transaction_type === 'income' && !!tx.is_reversal;

/** Tipo e valor com que o lançamento entra no resultado (DRE, rankings, cartões, projeto). */
export function resultEntry(
  tx: Pick<Transaction, 'transaction_type' | 'is_reversal' | 'amount'>
): { type: TransactionType; amount: number } {
  return isReversal(tx) ? { type: 'expense', amount: -tx.amount } : { type: tx.transaction_type, amount: tx.amount };
}

/** Categorias oferecidas a um estorno. `keepId`: a gravada ou a da despesa escolhida, mesmo desativada. */
export function reversalCategories(categories: readonly Category[], companyId: string, keepId?: string | null): Category[] {
  return categories.filter(
    (c) =>
      c.company_id === companyId &&
      c.parent_id !== null &&
      EXPENSE_GROUPS.has(c.group_type) &&
      (c.is_active || c.id === keepId)
  );
}

/** Data em que o dinheiro se moveu, ou em que está previsto. */
const cashDate = (tx: Pick<Transaction, 'payment_date' | 'due_date'>): string => tx.payment_date ?? tx.due_date;

const party = (name: string | null | undefined): string =>
  (name ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

const cents = (value: number): number => Math.round(value * 100);

/** O que se sabe do estorno ao escolher a despesa (um lançamento gravado ou uma linha do extrato). */
export interface ReversalEntry {
  id?: string;
  company_id: string;
  amount: number;
  counterparty_name?: string | null;
  /** Data de caixa */
  date: string;
}

/** Despesas que podem ter sido devolvidas: primeiro as de mesmo valor, depois do mesmo favorecido, depois as recentes. */
export function reversalCandidates(entry: ReversalEntry, transactions: readonly Transaction[]): Transaction[] {
  const name = party(entry.counterparty_name);
  const rank = (t: Transaction) =>
    (cents(t.amount) === cents(entry.amount) ? 2 : 0) + (name && party(t.counterparty_name) === name ? 1 : 0);
  return transactions
    .filter(
      (t) =>
        t.id !== entry.id &&
        t.company_id === entry.company_id &&
        t.transaction_type === 'expense' &&
        t.status !== 'canceled' &&
        cashDate(t) <= entry.date
    )
    .sort((a, b) => rank(b) - rank(a) || cashDate(b).localeCompare(cashDate(a)));
}

/**
 * Mensagem de recusa, ou `null` quando o estorno pode ser gravado. Mesma regra do banco (migration 0017).
 * `original`: a despesa escolhida agora; omitir quando o vínculo gravado não muda.
 */
export function validateReversal(
  entry: { id?: string; company_id: string; amount: number; category_id: string | null },
  original: Transaction | null,
  transactions: readonly Transaction[]
): string | null {
  if (!entry.category_id) return 'Escolha a categoria da despesa que foi devolvida.';
  if (!original) return null;
  if (original.company_id !== entry.company_id || original.transaction_type !== 'expense' || original.status === 'canceled') {
    return 'A despesa original precisa ser uma saída desta empresa, não cancelada.';
  }
  const others = transactions
    .filter((t) => t.reversal_of_id === original.id && t.id !== entry.id && t.status !== 'canceled')
    .reduce((sum, t) => sum + cents(t.amount), 0);
  if (others + cents(entry.amount) > cents(original.amount)) {
    return 'A soma dos estornos passa do valor da despesa.';
  }
  return null;
}

/**
 * O que o estorno copia da despesa escolhida; a cópia vale no momento da escolha.
 * Categoria que não é de despesa (movimentação financeira) não é copiada: o titular escolhe.
 */
export const inheritFrom = (original: Transaction, categories: readonly Category[]) => ({
  category_id:
    categories.find((c) => c.id === original.category_id && EXPENSE_GROUPS.has(c.group_type))?.id ?? null,
  product_service_id: original.product_service_id,
  project_id: original.project_id,
});
