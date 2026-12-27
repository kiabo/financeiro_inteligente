/** Spec 013: criar, renomear e desativar categorias das empresas, na demonstração local. */
import { assert, assertEqual, assertRejects, runCases } from '../../../../scripts/testHarness.ts';
import { computeDreReport } from '../../health/healthEngine.ts';
import { createCategory, createCompany, fetchWorkspaceSnapshot, updateCategory } from '../repository.ts';
import type { Category, FinancialAccount, Transaction } from '../types.ts';

export function runCompanyCategoriesTests() {
  const tenant = 'tenant-013';
  const email = 'titular@teste.local';
  const snapshot = () => fetchWorkspaceSnapshot(tenant, email);

  const setup = async () => {
    localStorage.removeItem('vertice_module1_sandbox_v1');
    const company = await createCompany(tenant, email, { legal_name: 'Beta Ltda', cnpj: '11444777000161', group_id: null });
    const byCode = async (code: string) =>
      (await snapshot()).categories.find((c) => c.company_id === company.id && c.code === code) as Category;
    return { company, byCode };
  };

  /** Uma despesa paga de R$ 40 na categoria, lida pela DRE de dezembro. */
  const dreWithExpense = async (companyId: string, categoryId: string) => {
    const data = await snapshot();
    const account = { id: 'acc-013', tenant_id: tenant, company_id: companyId, is_active: true } as FinancialAccount;
    const expense = {
      id: 'tx-013', tenant_id: tenant, company_id: companyId, account_id: account.id, category_id: categoryId,
      transaction_type: 'expense', status: 'paid', amount: 40,
      competence_date: '2026-12-10', due_date: '2026-12-10', payment_date: '2026-12-10',
    } as Transaction;
    const report = computeDreReport({
      transactions: [expense], categories: data.categories, companies: data.companies, accounts: [account],
      activeContext: { scope: 'all_independent' }, regime: 'competence',
      startDate: '2026-12-01', endDate: '2026-12-31', compareStartDate: '2026-11-01', compareEndDate: '2026-11-30',
    });
    const fixed = report.lines.flatMap((line) => line.subGroups).find((group) => group.id === 'fixed_expense')!;
    return { fixed, net: report.lines.at(-1)!.currentAmount };
  };

  return runCases([
    ['empresa nova nasce com a 4.4 e a despesa nela entra em Despesas Fixas', async () => {
      const { company, byCode } = await setup();
      const meals = await byCode('4.4');
      assertEqual(meals.name, 'Refeições e Alimentação', 'nome');
      assertEqual(meals.group_type, 'fixed_expense', 'tipo');
      const { fixed, net } = await dreWithExpense(company.id, meals.id);
      assertEqual(fixed.currentAmount, 40, 'total do grupo');
      assertEqual(fixed.children.map((c) => `${c.code} ${c.label}`).join(), '4.4 Refeições e Alimentação', 'linha própria');
      assertEqual(net, -40, 'resultado');
    }],
    ['criar usa o próximo código do grupo; renomear mantém o código e muda a DRE', async () => {
      const { company, byCode } = await setup();
      const created = await createCategory(tenant, email, { parentId: (await byCode('4.0')).id, name: 'Assinaturas' });
      assertEqual(created.code, '4.5', 'código');
      assertEqual(created.is_system, false, 'do titular');
      await updateCategory(tenant, email, created.id, { name: 'Clubes' });
      assertEqual((await byCode('4.5')).name, 'Clubes', 'renomeada');
      const { fixed } = await dreWithExpense(company.id, created.id);
      assertEqual(fixed.children[0]!.label, 'Clubes', 'nome novo na DRE');
      const cost = await createCategory(tenant, email, { parentId: (await byCode('3.0')).id, name: 'Embalagens' });
      assertEqual(cost.code, '3.4', 'grupo 3.0 é editável na empresa');
    }],
    ['desativar e reativar: só as do titular, e a desativada segue na DRE', async () => {
      const { company, byCode } = await setup();
      const created = await createCategory(tenant, email, { parentId: (await byCode('4.0')).id, name: 'Assinaturas' });
      await updateCategory(tenant, email, created.id, { is_active: false });
      assertEqual((await byCode('4.5')).is_active, false, 'desativada');
      assertEqual((await dreWithExpense(company.id, created.id)).fixed.currentAmount, 40, 'lançamento antigo na DRE');
      await updateCategory(tenant, email, created.id, { is_active: true });
      assertEqual((await byCode('4.5')).is_active, true, 'reativada');
      const standard = await byCode('4.1');
      await assertRejects(() => updateCategory(tenant, email, standard.id, { is_active: false }), /padrão/, 'padrão');
      await updateCategory(tenant, email, standard.id, { name: 'Folha e Pró-labore' });
      assertEqual((await byCode('4.1')).name, 'Folha e Pró-labore', 'padrão pode ser renomeada');
    }],
    ['grupos 7.0 e 8.0 e a linha do grupo não mudam', async () => {
      const { byCode } = await setup();
      for (const code of ['7.0', '8.0', '4.1']) {
        const parent = await byCode(code);
        await assertRejects(() => createCategory(tenant, email, { parentId: parent.id, name: 'Nova' }), /neste grupo/, code);
      }
      for (const code of ['7.1', '8.2', '4.0']) {
        const target = await byCode(code);
        await assertRejects(() => updateCategory(tenant, email, target.id, { name: 'Outro nome' }), /usada pelo sistema/, code);
      }
    }],
    ['nome repetido, com documento ou do Cofre é recusado ao criar e ao renomear', async () => {
      const { byCode } = await setup();
      const parent = await byCode('5.0');
      const created = await createCategory(tenant, email, { parentId: parent.id, name: 'Brindes' });
      for (const [name, reason] of [
        ['refeicoes e alimentacao', /Já existe/],
        ['Nota 529.982.247-25', /CPF nem CNPJ/],
        ['Compras da Beta Ltda', /Cofre/],
      ] as const) {
        await assertRejects(() => createCategory(tenant, email, { parentId: parent.id, name }), reason, `criar ${name}`);
        await assertRejects(() => updateCategory(tenant, email, created.id, { name }), reason, `renomear ${name}`);
      }
      assert((await byCode(created.code)).name === 'Brindes', 'nada mudou');
    }],
  ]);
}
