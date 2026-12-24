/** Spec 012: o servidor (MCP, avisos, agenda, leitura de recibo) não enxerga o Pessoal (CA5). */
import { assert, assertEqual, assertRejects, runCases } from '../../scripts/testHarness.ts';
import { buildAnonymizedCfoContext } from '../../src/modules/ai-cfo/aiContextBuilder.ts';
import { mixedWorkspace, PERSON_CPF } from '../../src/modules/core/__tests__/fixtures/mixedWorkspace.ts';
import { buildAgendaItems } from '../integrations/alerts/agendaBuilder.ts';
import { composeDueTodayMessage, composeWeeklySummary } from '../integrations/alerts/notificationService.ts';
import { assertReceiptAllowed } from '../integrations/ocrClassifier.ts';
import { syncTenantMcpBridge } from '../mcpHandler.ts';
import { loadTenantWorkspace } from '../tenantData.ts';

const TABLES: Record<string, string> = {
  business_groups: 'groups',
  companies: 'companies',
  financial_accounts: 'accounts',
  anonymization_vault: 'vault',
  categories: 'categories',
  products_services: 'productsServices',
  transactions: 'transactions',
  projects: 'projects',
  project_forecast_items: 'projectForecastItems',
  debts: 'debts',
  debt_installments: 'debtInstallments',
  tax_obligations: 'taxObligations',
};

function load() {
  const { mixed } = mixedWorkspace();
  const source = mixed as unknown as Record<string, Array<Record<string, unknown>>>;
  return loadTenantWorkspace('t', async (table) => source[TABLES[table]!]!);
}

/** Tudo o que só existe no Pessoal do cenário. O nome e o CPF ficam no cofre, que não sai do servidor. */
const PERSONAL_TERMS = /Zeferin|Padaria Quintela|Acácias|Particular|PES_01|CTA_02|CRD_02|PRJ_02/;

export function runPersonalSeparationTests() {
  return runCases([
    ['workspace do servidor traz só as empresas; o cofre fica inteiro', async () => {
      const ws = await load();
      assertEqual(ws.companies.length, 1, 'uma empresa');
      assert(!PERSONAL_TERMS.test(JSON.stringify({ ...ws, vault: [] })), 'dado pessoal no workspace');
      assert(ws.vault.some((v) => v.sensitive_identifier === PERSON_CPF), 'CPF continua na lista de termos proibidos');
    }],
    ['agenda, alerta, resumo semanal e contexto do MCP sem nenhum termo pessoal', async () => {
      const ws = await load();
      const items = buildAgendaItems(ws, { todayISO: '2026-12-24', fromISO: '2026-08-01', toISO: '2027-02-01' });
      assert(items.length > 0, 'o cenário tem itens das empresas');
      const context = buildAnonymizedCfoContext({ ...ws, activeContext: { scope: 'all_independent' }, regime: 'cash', todayISO: '2026-12-24' }).context;
      const sent = JSON.stringify([items, composeDueTodayMessage(items, true, '2026-12-24'), composeWeeklySummary(context), context]);
      assert(!PERSONAL_TERMS.test(sent), `termo pessoal: ${PERSONAL_TERMS.exec(sent)?.[0]}`);
      assert(!sent.includes(PERSON_CPF), 'CPF em aviso');
    }],
    ['ponte MCP recusa contexto do Pessoal', async () => {
      const { mixed } = mixedWorkspace();
      const personal = buildAnonymizedCfoContext({ ...(await load()), activeContext: { scope: 'all_independent' }, regime: 'cash' }).context;
      for (const context of [{ ...personal, scopeToken: 'PES_01' }, { ...personal, profile: 'personal' as const }]) {
        await assertRejects(() => syncTenantMcpBridge({ tenantId: mixed.companies[0]!.tenant_id, anonymizedContext: context, tokens: [] }), /Pessoal/, 'deveria recusar');
      }
    }],
    ['leitura de recibo recusa o perfil pessoal', async () => {
      await assertRejects(() => assertReceiptAllowed({ kind: 'personal' }), /Pessoal/, 'deveria recusar');
      await assertRejects(() => assertReceiptAllowed(null), /não encontrada/, 'empresa de outro titular');
      assertReceiptAllowed({ kind: 'business' });
    }],
  ]);
}
