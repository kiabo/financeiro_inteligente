/** Spec 012: criar o perfil Pessoal e editar categorias, na demonstração local (CA1). */
import { assert, assertEqual, assertRejects, runCases } from '../../../../scripts/testHarness.ts';
import {
  createCategory,
  createCompany,
  createPersonalProfile,
  fetchWorkspaceSnapshot,
  updateCategory,
} from '../repository.ts';

const PERSONAL_CODES = ['1.1', '1.2', '1.3', '2.1', '4.1', '4.2', '4.3', '5.1', '5.2', '5.3', '5.4', '7.1', '7.2', '7.4', '8.1', '8.2'];

export function runPersonalProfileTests() {
  const tenant = 'tenant-012';
  const email = 'titular@teste.local';
  const snapshot = () => fetchWorkspaceSnapshot(tenant, email);
  const reset = () => localStorage.removeItem('vertice_module1_sandbox_v1');

  return runCases([
    ['perfil nasce com PES_01, CPF e o plano de pessoa física', async () => {
      reset();
      await assertRejects(() => createPersonalProfile(tenant, email, { name: 'Ana Teste', cpf: '111.111.111-11' }), /CPF/, 'CPF inválido');
      const profile = await createPersonalProfile(tenant, email, { name: 'Ana Teste', cpf: '529.982.247-25' });
      assertEqual(profile.analytical_token, 'PES_01', 'token');
      assertEqual(profile.cpf, '52998224725', 'CPF só com dígitos');
      assertEqual(profile.cnpj, null, 'sem CNPJ');
      const data = await snapshot();
      const cats = data.categories.filter((c) => c.company_id === profile.id);
      assertEqual(cats.filter((c) => c.parent_id).map((c) => c.code).sort().join(), PERSONAL_CODES.join(), 'plano pessoal');
      assert(data.vault.some((v) => v.entity_id === profile.id && v.sensitive_identifier === '52998224725'), 'CPF no cofre');
      await assertRejects(() => createPersonalProfile(tenant, email, { name: 'Outra', cpf: '111.444.777-35' }), /já tem um perfil/, 'segundo perfil');
    }],
    ['empresa nova continua com o plano de empresa, agora com a 7.4', async () => {
      reset();
      const company = await createCompany(tenant, email, { legal_name: 'Beta Ltda', cnpj: '11444777000161', group_id: null });
      const codes = (await snapshot()).categories.filter((c) => c.company_id === company.id).map((c) => c.code);
      assert(codes.includes('3.1') && codes.includes('7.4'), 'plano de empresa com 7.4');
    }],
    ['categorias pessoais: criar, renomear e desativar', async () => {
      reset();
      const profile = await createPersonalProfile(tenant, email, { name: 'Ana Teste', cpf: '52998224725' });
      const parent = (await snapshot()).categories.find((c) => c.company_id === profile.id && c.code === '5.0')!;
      const created = await createCategory(tenant, email, { parentId: parent.id, name: 'Animais' });
      assertEqual(created.code, '5.5', 'próximo código do grupo');
      assertEqual(created.group_type, 'variable_expense', 'grupo herdado');
      await updateCategory(tenant, email, created.id, { name: 'Pets', is_active: false });
      const after = (await snapshot()).categories.find((c) => c.id === created.id)!;
      assertEqual(after.name, 'Pets', 'renomeada');
      assertEqual(after.is_active, false, 'desativada');
      await assertRejects(() => createCategory(tenant, email, { parentId: parent.id, name: 'x' }), /nome/i, 'nome curto');
    }],
    ['categorias de empresa não são editáveis por aqui', async () => {
      reset();
      const company = await createCompany(tenant, email, { legal_name: 'Beta Ltda', cnpj: '11444777000161', group_id: null });
      const parent = (await snapshot()).categories.find((c) => c.company_id === company.id && c.code === '5.0')!;
      await assertRejects(() => createCategory(tenant, email, { parentId: parent.id, name: 'Nova' }), /Pessoal/, 'deveria recusar');
    }],
  ]);
}
