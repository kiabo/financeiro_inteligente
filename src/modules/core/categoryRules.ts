/** Spec 013: regras do plano de contas editável (empresas) e do Pessoal (spec 012). */
import { GENERIC_CNPJ_PATTERN, GENERIC_CPF_PATTERN, verifyZeroLeakage } from '../vault/anonymizer.ts';
import type { Category, VaultEntry } from './types';

export type CategoryOwnerKind = 'business' | 'personal';

/** Ficam de fora da empresa o 7.0 e o 8.0: o sistema depende deles para classificar sozinho. */
const EDITABLE_GROUP_CODES: Record<CategoryOwnerKind, string[]> = {
  business: ['1.0', '2.0', '3.0', '4.0', '5.0', '6.0'],
  personal: ['1.0', '2.0', '4.0', '5.0'],
};

export const editableGroupCodes = (kind: CategoryOwnerKind): string[] => EDITABLE_GROUP_CODES[kind];

export function categoryPermissions(
  category: Category,
  parent: Category | undefined,
  kind: CategoryOwnerKind
): { rename: boolean; toggle: boolean } {
  const editable = Boolean(category.parent_id && parent && editableGroupCodes(kind).includes(parent.code));
  // Categoria padrão de empresa não se desativa: as regras automáticas a procuram pelo código
  return { rename: editable, toggle: editable && (kind === 'personal' || !category.is_system || !category.is_active) };
}

export const normalizeCategoryName = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** `others` são as demais categorias da mesma empresa. O nome segue para a IA na leitura de comprovantes. */
export function categoryNameError(
  name: string,
  others: readonly Category[],
  vault: readonly VaultEntry[]
): string | null {
  const wanted = normalizeCategoryName(name);
  if (others.some((c) => normalizeCategoryName(c.name) === wanted)) {
    return 'Já existe uma categoria com este nome nesta empresa.';
  }
  if ([GENERIC_CNPJ_PATTERN, GENERIC_CPF_PATTERN].some((pattern) => new RegExp(pattern.source).test(name))) {
    return 'O nome não pode ter CPF nem CNPJ.';
  }
  const [leaked] = verifyZeroLeakage(name, vault).leakedTerms;
  return leaked ? `O nome contém “${leaked}”, protegido pelo Cofre de Privacidade. Use um nome genérico.` : null;
}
