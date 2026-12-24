/**
 * Spec 008: regras criadas pelo titular. Só elas agem sozinhas na importação, e apenas em linha
 * sem nenhuma sugestão de lançamento existente (CA2).
 */
import type { Category, FinancialAccount } from '../core/types';
import type { OperationType } from './operationTypes';
import { buildStatementActions, type StatementActions, type StatementLineData } from './reconciliationPlan';
import { normalizeStatementText } from './statementLines';

export interface StatementRule {
  id: string;
  account_id: string | null; // nulo = todas
  direction: 'in' | 'out';
  match_text: string;
  operation_type: OperationType;
  category_id: string | null;
  other_account_id: string | null; // com categoria: despesa de outra empresa; sem: transferência
  is_active: boolean;
}

export type NewStatementRule = Omit<StatementRule, 'id' | 'is_active'>;

/** Observação dos lançamentos que uma regra criou. */
export const CREATED_BY_RULE = 'Criado por regra do extrato';

/** A regra ativa mais específica (texto mais longo) que vale para a linha. */
export function findRule(line: StatementLineData, accountId: string, rules: readonly StatementRule[]): StatementRule | null {
  const text = normalizeStatementText(line.description);
  const direction = line.amount > 0 ? 'in' : 'out';
  return (
    rules
      .filter((r) => r.is_active && r.direction === direction && (r.account_id === null || r.account_id === accountId))
      .filter((r) => text.includes(normalizeStatementText(r.match_text)))
      .sort((a, b) => b.match_text.length - a.match_text.length)[0] ?? null
  );
}

/** O que a regra manda fazer com a linha, ou null se nenhuma se aplica. */
export function planRuleActions(input: {
  line: StatementLineData;
  hasSuggestion: boolean;
  rules: readonly StatementRule[];
  account: FinancialAccount;
  accounts: readonly FinancialAccount[];
  categories: readonly Category[];
}): StatementActions | null {
  const { line, account, accounts, categories } = input;
  if (input.hasSuggestion) return null;
  // Spec 012: a regra vale só no lado em que nasceu (contas e categorias recebidas são de um lado só)
  const known = (id: string | null, list: ReadonlyArray<{ id: string }>) => id === null || list.some((item) => item.id === id);
  const rules = input.rules.filter(
    (r) => known(r.account_id, accounts) && known(r.category_id, categories) && known(r.other_account_id, accounts)
  );
  const rule = findRule(line, account.id, rules);
  if (!rule || (!rule.category_id && !rule.other_account_id)) return null;

  const actions = buildStatementActions({
    line,
    account,
    accounts,
    categories,
    decision: rule.category_id
      ? {
          kind: 'create',
          description: line.description,
          categoryId: rule.category_id,
          productId: null,
          projectId: null,
          otherAccountId: rule.other_account_id ?? undefined,
        }
      : { kind: 'transfer', otherAccountId: rule.other_account_id!, description: line.description },
  });
  if (actions.resolution !== 'apply') return actions;
  return {
    ...actions,
    operation_type: rule.operation_type,
    create: actions.create.map((c) => ({ ...c, notes: c.notes ? `${c.notes} · ${CREATED_BY_RULE}` : CREATED_BY_RULE })),
  };
}
