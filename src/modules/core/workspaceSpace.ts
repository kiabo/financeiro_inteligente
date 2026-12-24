/**
 * Spec 012: separação entre as duas visões. É o único lugar que decide o que é Empresas e o que é
 * Pessoal; o navegador usa antes de entregar os dados às telas e o servidor antes do MCP e dos avisos.
 * O cofre fica inteiro: ele é a lista de termos que nunca podem sair para a IA.
 */
import type { AiInsight, Company } from './types.ts';
import type { WorkspaceCfoSource } from '../ai-cfo/cfoAgent.ts';

export type Space = 'business' | 'personal';

/** Token analítico fixo do perfil pessoal (migration 0011). */
export const PERSONAL_TOKEN = 'PES_01';

export function isPersonal(company: Pick<Company, 'kind'>): boolean {
  return company.kind === 'personal';
}

/** As telas recebem só um lado: se há o perfil entre as "empresas", a visão é a Pessoal. */
export function isPersonalView(companies: ReadonlyArray<Pick<Company, 'kind'>>): boolean {
  return companies.some(isPersonal);
}

export function splitWorkspace<T extends WorkspaceCfoSource & { aiInsights?: AiInsight[] }>(workspace: T, space: Space): T {
  const personal = space === 'personal';
  const companies = workspace.companies.filter((c) => isPersonal(c) === personal);
  const companyIds = new Set(companies.map((c) => c.id));
  const ofSpace = <R extends { company_id: string }>(rows: readonly R[]): R[] => rows.filter((r) => companyIds.has(r.company_id));

  const projects = ofSpace(workspace.projects);
  const debts = ofSpace(workspace.debts);
  const projectIds = new Set(projects.map((p) => p.id));
  const debtIds = new Set(debts.map((d) => d.id));

  return {
    ...workspace,
    companies,
    groups: personal ? [] : workspace.groups,
    accounts: ofSpace(workspace.accounts),
    categories: ofSpace(workspace.categories),
    // Produtos sem empresa (de grupo ou gerais) são do catálogo das empresas
    productsServices: personal ? [] : workspace.productsServices.filter((p) => !p.company_id || companyIds.has(p.company_id)),
    transactions: ofSpace(workspace.transactions),
    projects,
    projectForecastItems: workspace.projectForecastItems.filter((f) => projectIds.has(f.project_id)),
    debts,
    debtInstallments: workspace.debtInstallments.filter((i) => debtIds.has(i.debt_id)),
    taxObligations: ofSpace(workspace.taxObligations),
    ...(workspace.aiInsights ? { aiInsights: workspace.aiInsights.filter((i) => (i.scope_token === PERSONAL_TOKEN) === personal) } : {}),
  };
}
