/** Spec 013: o que o titular pode mudar no plano de contas e quais nomes são recusados. */
import { assert, assertEqual, runCases } from '../../../../scripts/testHarness.ts';
import { categoryNameError, categoryPermissions, editableGroupCodes } from '../categoryRules.ts';
import type { Category, VaultEntry } from '../types.ts';

const category = (code: string, extra: Partial<Category> = {}): Category => ({
  id: code, tenant_id: 't', company_id: 'emp', parent_id: code.endsWith('.0') ? null : `${code.split('.')[0]}.0`,
  code, name: `Categoria ${code}`, group_type: 'fixed_expense', direction: 'outflow',
  is_system: true, is_active: true, created_at: '', updated_at: '', ...extra,
});

const vaultEntry = (extra: Partial<VaultEntry>): VaultEntry => ({
  id: 'v', tenant_id: 't', entity_type: 'company', entity_id: 'emp', analytical_token: 'EMP_01',
  real_label: 'Padaria Aurora', sensitive_identifier: '11444777000161', secondary_aliases: ['Aurora Pães'],
  is_archived: false, created_at: '', updated_at: '', ...extra,
});

export function runCategoryRulesTests() {
  const permissions = (code: string, extra: Partial<Category> = {}) =>
    categoryPermissions(category(code, extra), category(`${code.split('.')[0]}.0`), 'business');
  const others = [category('4.1', { name: 'Refeições e Alimentação' })];
  const vault = [vaultEntry({})];

  return runCases([
    ['grupos editáveis: 1 a 6 na empresa; os de sempre no Pessoal', () => {
      assertEqual(editableGroupCodes('business').join(), '1.0,2.0,3.0,4.0,5.0,6.0', 'empresa');
      assertEqual(editableGroupCodes('personal').join(), '1.0,2.0,4.0,5.0', 'pessoal');
    }],
    ['categoria padrão: renomeia, não desativa', () => {
      const p = permissions('4.1');
      assert(p.rename && !p.toggle, JSON.stringify(p));
    }],
    ['categoria do titular: renomeia, desativa e reativa', () => {
      assert(permissions('4.5', { is_system: false }).toggle, 'desativar');
      assert(permissions('4.5', { is_system: false, is_active: false }).toggle, 'reativar');
    }],
    ['grupos 7.0, 8.0 e a própria linha do grupo ficam só para leitura', () => {
      for (const code of ['7.1', '8.2']) {
        const p = permissions(code, { is_system: false });
        assert(!p.rename && !p.toggle, code);
      }
      const root = categoryPermissions(category('4.0'), undefined, 'business');
      assert(!root.rename && !root.toggle, 'grupo');
    }],
    ['Pessoal continua podendo desativar categoria padrão', () => {
      assert(categoryPermissions(category('4.1'), category('4.0'), 'personal').toggle, 'pessoal');
    }],
    ['nome repetido é recusado, mesmo com outra caixa, sem acento ou com espaços a mais', () => {
      for (const name of ['Refeições e Alimentação', 'refeicoes  E alimentacao ']) {
        assert(categoryNameError(name, others, vault)?.includes('Já existe'), name);
      }
    }],
    ['CPF e CNPJ no nome são recusados', () => {
      for (const name of ['Diárias 529.982.247-25', 'Nota 52998224725', 'Fornecedor 19.131.243/0001-97']) {
        assert(categoryNameError(name, others, vault)?.includes('CPF nem CNPJ'), name);
      }
    }],
    ['nome do Cofre é recusado e a mensagem diz qual', () => {
      assert(categoryNameError('Lanches da padaria aurora', others, vault)?.includes('Padaria Aurora'), 'nome');
      assert(categoryNameError('Aurora Pães - compras', others, vault)?.includes('Aurora Pães'), 'apelido');
    }],
    ['nome comum passa', () => {
      assertEqual(categoryNameError('Material de escritório', others, vault), null, 'comum');
    }],
  ]);
}
