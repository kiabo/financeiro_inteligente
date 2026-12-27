import { DEFAULT_BRAND_NAME } from './defaults.ts';

/**
 * O nome do sistema entra em textos que vão para IA externa (instruções do CFO virtual e aviso do MCP).
 * Se ele bater com nome de empresa ou termo do Cofre, não pode sair (constituição nº 1): devolve `null`
 * e quem chama usa um texto neutro. Na dúvida, prefere o neutro.
 */
const GENERIC = new Set([
  'banco', 'conta', 'corrente', 'principal', 'poupanca', 'empresa', 'grupo', 'sistema', 'gestao', 'painel',
  'financeiro', 'financeira', 'financas', 'consultoria', 'servicos', 'solucoes', 'comercio', 'industria',
  'produto', 'projeto', 'controle', 'digital', 'caixa', 'cartao', 'ltda', 'eireli',
]);

const normalize = (text: string) =>
  text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const distinctive = (text: string) => normalize(text).split(' ').filter((w) => w.length >= 4 && !GENERIC.has(w));

export function brandNameForAi(name: string, sensitiveTerms: readonly string[]): string | null {
  if (name === DEFAULT_BRAND_NAME) return name;
  if ((name.match(/\d/g)?.length ?? 0) >= 11) return null;
  const joined = normalize(name).replace(/ /g, '');
  const identifying = sensitiveTerms.some((term) => distinctive(term).some((word) => joined.includes(word)));
  return identifying ? null : name;
}
