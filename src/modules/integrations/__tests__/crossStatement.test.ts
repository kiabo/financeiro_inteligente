/** Spec 012 (CA3, CA4): declarar pela linha do extrato e importar os dois lados sem duplicar. */
import { assert, assertEqual, runCases } from '../../../../scripts/testHarness.ts';
import { crossKindsForLine } from '../../core/crossMovements.ts';
import { mixedWorkspace, tx } from '../../core/__tests__/fixtures/mixedWorkspace.ts';
import type { Category, Transaction } from '../../core/types.ts';
import { matchStatementLines } from '../reconciliationEngine.ts';
import { buildStatementActions } from '../reconciliationPlan.ts';

export function runCrossStatementTests() {
  const { mixed } = mixedWorkspace();
  const base = mixed.categories[0]!;
  const cat = (company: 'emp' | 'pes', code: string): Category => ({
    ...base, id: `${company}-${code}`, company_id: company, parent_id: 'root', code, direction: 'outflow',
  });
  const categories = [cat('emp', '4.1'), cat('emp', '5.1'), cat('emp', '7.4'), cat('pes', '1.1'), cat('pes', '4.1'), cat('pes', '7.4')];
  const emp = mixed.accounts.find((a) => a.company_id === 'emp')!;
  const pes = mixed.accounts.find((a) => a.company_id === 'pes')!;
  const line = (amount: number) => ({ date: '2026-12-10', amount, description: 'PIX' });

  /** O que o banco gravaria a partir da declaração. */
  const declare = (account: typeof emp, amount: number, decision: Record<string, unknown>): Transaction[] => {
    const actions = buildStatementActions({
      line: line(amount), account, accounts: mixed.accounts.filter((a) => a.company_id === account.company_id), categories,
      decision: { kind: 'cross', description: '', ...decision } as never,
      both: { companies: mixed.companies, accounts: mixed.accounts, categories },
    });
    assert(actions.resolution === 'apply' && actions.link.length === 0, 'cria');
    return actions.resolution === 'apply' ? actions.create.map((r, i) => tx(`c${i}`, r.company_id, r.account_id, r)) : [];
  };
  const matched = (list: Transaction[], accountId: string, amount: number) =>
    matchStatementLines([{ index: 0, date: '2026-12-10', amount, description: 'PIX', fitId: null }], list, accountId, {
      alreadyReconciledIds: new Set(),
    })[0]!;

  return runCases([
    ['as opções dependem do lado e do sinal da linha', () => {
      assertEqual(crossKindsForLine('business', -1).join(), 'prolabore,profit_distribution,contribution_return,loan_return,company_paid_personal', 'empresa saindo');
      assertEqual(crossKindsForLine('business', 1).join(), 'contribution,owner_loan', 'empresa entrando');
      assertEqual(crossKindsForLine('personal', 1).join(), 'prolabore,profit_distribution,contribution_return,loan_return', 'pessoal entrando');
      assertEqual(crossKindsForLine('personal', -1).join(), 'contribution,owner_loan,owner_paid_company', 'pessoal saindo');
    }],
    ['declarado no extrato da empresa, o extrato pessoal sugere ligar', () => {
      const list = declare(emp, -3000, { crossKind: 'prolabore', otherAccountId: pes.id });
      const found = matched(list, pes.id, 3000);
      assertEqual(found.status, 'exact_match', 'casa');
      assertEqual(list.find((t) => t.id === found.transactionId)?.account_id, pes.id, 'na conta pessoal');
    }],
    ['declarado no extrato pessoal, o da empresa sugere ligar', () => {
      const list = declare(pes, 3000, { crossKind: 'prolabore', otherAccountId: emp.id });
      assertEqual(matched(list, emp.id, -3000).status, 'exact_match', 'casa');
    }],
    ['pontas fora do extrato nunca são sugeridas', () => {
      const list = declare(emp, -800, { crossKind: 'company_paid_personal', nature: 'prolabore', categoryId: 'pes-4.1', otherAccountId: pes.id });
      assertEqual(matched(list, pes.id, 800).status, 'unmatched', 'renda fora do extrato');
      assertEqual(matched(list, pes.id, -800).status, 'unmatched', 'despesa fora do extrato');
    }],
    ['recusa tipo que não combina com a linha', () => {
      let refused = false;
      try { declare(emp, 500, { crossKind: 'prolabore', otherAccountId: pes.id }); } catch { refused = true; }
      assert(refused, 'entrada na empresa não é pró-labore');
    }],
  ]);
}
