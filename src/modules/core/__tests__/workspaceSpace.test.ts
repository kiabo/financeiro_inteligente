/** Spec 012: separação entre Empresas e Pessoal (CA2) e validação de CPF (CA1). */
import { assert, assertEqual, runCases } from '../../../../scripts/testHarness.ts';
import { formatCPF, isValidCPF } from '../../../lib/utils.ts';
import { computeDreReport, computeFinancialHealthDiagnostics, resolveComparisonPeriods } from '../../health/healthEngine.ts';
import { computeAccountBalances } from '../repository.ts';
import { splitWorkspace } from '../workspaceSpace.ts';
import { mixedWorkspace } from './fixtures/mixedWorkspace.ts';

const ALL = { scope: 'all_independent' } as const;

export function runWorkspaceSpaceTests() {
  return runCases([
    ['CPF: dígitos verificadores e formatação', () => {
      assert(isValidCPF('529.982.247-25'), 'CPF válido recusado');
      assert(!isValidCPF('529.982.247-24'), 'dígito errado aceito');
      assert(!isValidCPF('111.111.111-11'), 'dígitos repetidos aceitos');
      assert(!isValidCPF('1234567890'), 'tamanho errado aceito');
      assertEqual(formatCPF('52998224725'), '529.982.247-25', 'formatação');
    }],
    ['cada recorte só tem o seu lado; o cofre fica inteiro', () => {
      const { mixed } = mixedWorkspace();
      const business = splitWorkspace(mixed, 'business');
      const personal = splitWorkspace(mixed, 'personal');
      for (const key of ['companies', 'accounts', 'categories', 'transactions', 'debts', 'debtInstallments', 'taxObligations', 'projects', 'projectForecastItems'] as const) {
        assert(business[key].length > 0 && personal[key].length > 0, `${key}: os dois lados têm dados`);
        assertEqual(business[key].length + personal[key].length, mixed[key].length, `${key}: nada se perde nem se repete`);
      }
      assertEqual(personal.groups.length, 0, 'Pessoal não tem grupos');
      assertEqual(personal.productsServices.length, 0, 'Pessoal não tem produtos (nem os sem empresa)');
      assertEqual(business.productsServices.length, mixed.productsServices.length, 'produtos ficam nas empresas');
      assertEqual(business.vault.length, mixed.vault.length, 'cofre inteiro');
      assertEqual(personal.vault.length, mixed.vault.length, 'cofre inteiro');
      assert(business.aiInsights.every((i) => i.scope_token !== 'PES_01'), 'análise pessoal fora das empresas');
      assert(personal.aiInsights.every((i) => i.scope_token === 'PES_01'), 'só análise pessoal no Pessoal');
    }],
    ['DRE, saúde e saldos das empresas iguais com e sem o Pessoal', () => {
      const { mixed, businessOnly } = mixedWorkspace();
      const split = splitWorkspace(mixed, 'business');
      const periods = resolveComparisonPeriods({ preset: 'month_mom', referenceMonth: '2026-12' });
      const run = (w: typeof businessOnly) => ({
        dre: computeDreReport({ ...w, activeContext: ALL, regime: 'cash', startDate: periods.current.start, endDate: periods.current.end, compareStartDate: periods.compare.start, compareEndDate: periods.compare.end }),
        health: computeFinancialHealthDiagnostics({ ...w, activeContext: ALL, regime: 'cash', periods, todayISO: '2026-12-24', targetMarginPct: 15 }),
        balances: computeAccountBalances(w.accounts, w.transactions, w.companies, ALL),
      });
      assertEqual(JSON.stringify(run(split)), JSON.stringify(run(businessOnly)), 'resultado mudou com dados pessoais');
      assert(JSON.stringify(run(mixed)) !== JSON.stringify(run(businessOnly)), 'o cenário não detectaria uma mistura');
    }],
  ]);
}
