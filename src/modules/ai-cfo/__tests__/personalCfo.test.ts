/** Spec 012 (CA6): o CFO Virtual analisa o Pessoal sem CPF nem nomes, separado das empresas. */
import { assert, assertEqual, runCases } from '../../../../scripts/testHarness.ts';
import { cfoSystemInstruction } from '../../../../server/aiProvider.ts';
import { PERSON_CPF, PERSON_NAME, mixedWorkspace } from '../../core/__tests__/fixtures/mixedWorkspace.ts';
import { splitWorkspace } from '../../core/workspaceSpace.ts';
import { buildAnonymizedCfoContext } from '../aiContextBuilder.ts';

export function runPersonalCfoTests() {
  const build = (space: 'business' | 'personal') => {
    const view = splitWorkspace(mixedWorkspace().mixed, space);
    return buildAnonymizedCfoContext({
      ...view,
      activeContext: space === 'personal' ? { scope: 'company', companyId: view.companies[0]!.id } : { scope: 'all_independent' },
      todayISO: '2026-12-24',
    });
  };
  const personalTerms = [PERSON_NAME, 'Zeferino', PERSON_CPF, '529.982.247-25', 'Conta Particular', 'Padaria Quintela', 'Acácias', 'Credor Particular'];

  return runCases([
    ['contexto pessoal é marcado, sai com PES_01 e sem CPF nem nomes', () => {
      const built = build('personal');
      assertEqual(built.context.profile, 'personal', 'marca');
      assertEqual(built.context.scopeToken, 'PES_01', 'escopo');
      for (const term of personalTerms) assert(!built.serializedJson.includes(term), `vazou: ${term}`);
      assert(built.tokensDetected.includes('PES_01'), 'token detectado');
      assert(!built.serializedJson.includes('EMP_01'), 'empresa não entra');
    }],
    ['contexto das empresas não tem nada pessoal', () => {
      const built = build('business');
      assertEqual(built.context.profile, undefined, 'sem marca');
      for (const term of [...personalTerms, 'PES_01', 'CTA_02', 'CRD_02', 'PRJ_02', '9000']) {
        assert(!built.serializedJson.includes(term), `entrou: ${term}`);
      }
    }],
    ['o servidor usa a instrução de pessoa física só para o Pessoal', () => {
      assert(cfoSystemInstruction('analysis', build('personal').context).includes('PESSOA FÍSICA'), 'análise');
      assert(cfoSystemInstruction('chat', build('personal').context).includes('PESSOA FÍSICA'), 'conversa');
      assert(!cfoSystemInstruction('analysis', build('business').context).includes('PESSOA FÍSICA'), 'empresas');
    }],
  ]);
}
