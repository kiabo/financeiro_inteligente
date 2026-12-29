/**
 * Executa todas as suítes de teste do projeto: `npm test`
 * (as suítes dos Módulos 1–5 mantêm seu formato original e também são exibidas na UI).
 */
import { runAccountBalancesTests } from '../src/modules/core/__tests__/accountBalances.test.ts';
import { runAccountDeletionTests } from '../src/modules/core/__tests__/accountDeletion.test.ts';
import { runPaginationTests } from '../src/modules/core/__tests__/pagination.test.ts';
import { runTransactionEditTests } from '../src/modules/core/__tests__/transactionEdit.test.ts';
import { runExtratoTests } from '../src/modules/integrations/__tests__/extrato.test.ts';
import { runRoutesTests } from '../src/modules/core/__tests__/routes.test.ts';
import { runRolesTests } from '../src/modules/core/__tests__/roles.test.ts';
import { runNoModuleLabelsTests } from '../src/modules/core/__tests__/noModuleLabels.test.ts';
import { runAiContextBuilderTests } from '../src/modules/ai-cfo/__tests__/aiContextBuilder.test.ts';
import { runHealthEngineUnitTests } from '../src/modules/health/__tests__/healthEngine.test.ts';
import { runModule6ClientTests } from '../src/modules/integrations/__tests__/module6Client.test.ts';
import { runProjectCalculatorUnitTests } from '../src/modules/projects/__tests__/projectCalculator.test.ts';
import { runAnonymizerUnitTests } from '../src/modules/vault/__tests__/anonymizer.test.ts';
import { runHistoryPeriodTests } from '../src/modules/integrations/__tests__/historyPeriod.test.ts';
import { runHistoryTests } from '../server/__tests__/history.test.ts';
import { runHistoryUpsertTests } from '../server/__tests__/historyUpsert.test.ts';
import { runHistoryRunnerTests } from '../server/__tests__/historyRunner.test.ts';
import { runHistoryServiceTests } from '../server/__tests__/historyService.test.ts';
import { runConnectionSecretsTests } from '../server/__tests__/connectionSecrets.test.ts';
import { runDbOpsFormatTests } from '../src/modules/settings/__tests__/dbOps.test.ts';
import { runDbBackupTests } from '../server/__tests__/dbBackup.test.ts';
import { runModule6ServerTests } from '../server/__tests__/module6Server.test.ts';

import { runWorkspaceSpaceTests } from '../src/modules/core/__tests__/workspaceSpace.test.ts';

import { runPersonalSeparationTests } from '../server/__tests__/personalSeparation.test.ts';

import { runCpfPrivacyTests } from '../src/modules/vault/__tests__/cpf.test.ts';

import { runPersonalProfileTests } from '../src/modules/core/__tests__/personalProfile.test.ts';
import { runPersonalResultTests } from '../src/modules/core/__tests__/personalResult.test.ts';
import { runCrossMovementTests } from '../src/modules/core/__tests__/crossMovements.test.ts';
import { runCrossStatementTests } from '../src/modules/integrations/__tests__/crossStatement.test.ts';
import { runPersonalCfoTests } from '../src/modules/ai-cfo/__tests__/personalCfo.test.ts';

import { runStatementMapperTests } from '../server/__tests__/statementMapper.test.ts';

import { runStatementClientTests } from '../server/__tests__/statementClient.test.ts';

import { runStatementRunnerTests } from '../server/__tests__/statementRunner.test.ts';

import { runCategoryRulesTests } from '../src/modules/core/__tests__/categoryRules.test.ts';

import { runCompanyCategoriesTests } from '../src/modules/core/__tests__/companyCategories.test.ts';

import { runBrandTests } from '../server/__tests__/brand.test.ts';

import { runClientBrandTests } from '../src/modules/core/__tests__/brand.test.ts';

import { runMaskDocumentsTests } from '../server/__tests__/maskDocuments.test.ts';

import { runSicoobCertificateTests } from '../server/__tests__/sicoobCertificate.test.ts';

import { runSicoobClientTests } from '../server/__tests__/sicoobClient.test.ts';

import { runSicoobMapperTests } from '../server/__tests__/sicoobMapper.test.ts';

import { runSicoobRunnerTests } from '../server/__tests__/sicoobRunner.test.ts';
import { runMercadoPagoClientTests } from '../server/__tests__/mercadoPagoClient.test.ts';
import { runMercadoPagoMapperTests } from '../server/__tests__/mercadoPagoMapper.test.ts';
import { runMercadoPagoRunnerTests } from '../server/__tests__/mercadoPagoRunner.test.ts';

import { runSicoobRoutesTests } from '../server/__tests__/sicoobRoutes.test.ts';

import { runImportUndoTests } from '../src/modules/integrations/__tests__/importUndo.test.ts';
import { runReversalTests } from '../src/modules/core/__tests__/reversal.test.ts';

interface Result {
  name: string;
  passed: boolean;
  details: string;
}

const suites: Array<[string, () => Result[] | Promise<Result[]>]> = [
  ['Cofre de Anonimização (M1/M2)', runAnonymizerUnitTests],
  ['Regras do plano de contas (spec 013)', runCategoryRulesTests],
  ['Categorias das empresas (spec 013)', runCompanyCategoriesTests],
  ['Calculadora de Projetos (M3)', runProjectCalculatorUnitTests],
  ['Motor de Saúde Financeira (M4)', runHealthEngineUnitTests],
  ['Contexto Anonimizado da IA (M5)', runAiContextBuilderTests],
  ['Módulo 6 · Servidor (cripto, webhooks, alertas, backup)', runModule6ServerTests],
  ['Módulo 6 · Cliente (conciliação, OCR)', runModule6ClientTests],
  ['Interface sem referências a módulos (spec 001)', runNoModuleLabelsTests],
  ['Papéis e visibilidade do SQL (spec 001)', runRolesTests],
  ['Rotas por tela (spec 002)', runRoutesTests],
  ['Saldo inicial da conta (spec 003)', runAccountBalancesTests],
  ['Leitura paginada de lançamentos (spec 008)', runPaginationTests],
  ['Editar lançamento (spec 008)', runTransactionEditTests],
  ['Extrato em duas camadas (spec 008)', runExtratoTests],
  ['Excluir conta com lançamentos (mensagem)', runAccountDeletionTests],
  ['Importação de histórico · período (spec 004)', runHistoryPeriodTests],
  ['Importação de histórico por API (spec 004)', runHistoryTests],
  ['Importação de histórico · idempotência (spec 004)', runHistoryUpsertTests],
  ['Importação de histórico · execução em lotes (spec 004)', runHistoryRunnerTests],
  ['Importação de histórico · serviço e chave de API (spec 004)', runHistoryServiceTests],
  ['Troca do segredo do webhook (spec 007)', runConnectionSecretsTests],
  ['Backup do banco e uso do plano (spec 006)', runDbBackupTests],
  ['Painel Banco e backups · formatação (spec 006)', runDbOpsFormatTests],
  ['Separação Empresas × Pessoal (spec 012)', runWorkspaceSpaceTests],
  ['Perfil Pessoal e categorias (spec 012)', runPersonalProfileTests],
  ['Resultado e regras no Pessoal (spec 012)', runPersonalResultTests],
  ['Movimentos entre empresa e Pessoal (spec 012)', runCrossMovementTests],
  ['Movimento declarado pelo extrato (spec 012)', runCrossStatementTests],
  ['CFO Virtual no Pessoal (spec 012)', runPersonalCfoTests],
  ['CPF fora da IA (spec 012)', runCpfPrivacyTests],
  ['Pessoal fora do MCP e dos avisos (spec 012)', runPersonalSeparationTests],
  ['Extrato do Asaas · tipos de movimentação (spec 009)', runStatementMapperTests],
  ['Extrato do Asaas · consultas (spec 009)', runStatementClientTests],
  ['Extrato do Asaas · importação (spec 009)', runStatementRunnerTests],
  ['Marca da instância · servidor (spec 005)', runBrandTests],
  ['Marca da instância · navegador (spec 005)', runClientBrandTests],
  ['Documentos escondidos no extrato (spec 010)', runMaskDocumentsTests],
  ['Sicoob · certificado (spec 010)', runSicoobCertificateTests],
  ['Sicoob · consultas (spec 010)', runSicoobClientTests],
  ['Sicoob · movimentações (spec 010)', runSicoobMapperTests],
  ['Sicoob · importação (spec 010)', runSicoobRunnerTests],
  ['Sicoob · cadastro e teste da conexão (spec 010)', runSicoobRoutesTests],
  ['Desfazer importação e telas do Sicoob (spec 010)', runImportUndoTests],
  ['Mercado Pago · consultas do extrato (spec 011)', runMercadoPagoClientTests],
  ['Mercado Pago · movimentações (spec 011)', runMercadoPagoMapperTests],
  ['Mercado Pago · importação (spec 011)', runMercadoPagoRunnerTests],
  ['Estorno na categoria da despesa (spec 014)', runReversalTests],
];

let failures = 0;
let total = 0;
for (const [title, run] of suites) {
  console.log(`\n▶ ${title}`);
  const results = await run();
  for (const r of results) {
    total += 1;
    if (!r.passed) failures += 1;
    console.log(`  ${r.passed ? '✔' : '✘'} ${r.name}${r.passed ? '' : `\n      → ${r.details}`}`);
  }
}

console.log(`\n${total - failures}/${total} testes passaram.`);
if (failures > 0) process.exit(1);
