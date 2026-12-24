/** Spec 012: CPF do titular nunca vai à IA (CA6). */
import { assert, assertEqual, assertRejects, runCases } from '../../../../scripts/testHarness.ts';
import { assertZeroLeakagePayload, collectAllSensitiveTerms } from '../../ai-cfo/aiContextBuilder.ts';
import { mixedWorkspace, PERSON_CPF, PERSON_NAME } from '../../core/__tests__/fixtures/mixedWorkspace.ts';
import { sanitizeForAI, verifyZeroLeakage } from '../anonymizer.ts';

const FORMS = [PERSON_CPF, '529.982.247-25', '529 982 247 25', '529982247-25'];

export function runCpfPrivacyTests() {
  const { mixed } = mixedWorkspace();
  return runCases([
    ['CPF do cofre é mascarado em qualquer pontuação', () => {
      for (const form of FORMS) {
        const out = sanitizeForAI({ texto: `Pagamento para ${form} hoje` }, mixed.vault).sanitized.texto;
        assert(!out.replace(/\D/g, '').includes(PERSON_CPF), `vazou ${form}: ${out}`);
        assert(out.includes('PES_01'), `sem o token do perfil: ${out}`);
      }
    }],
    ['vazamento proposital é recusado', async () => {
      for (const form of FORMS) {
        assertEqual(verifyZeroLeakage({ texto: form }, mixed.vault).clean, false, `não detectou ${form}`);
      }
      await assertRejects(() => assertZeroLeakagePayload({ texto: PERSON_CPF }, mixed.vault, [], { rejectIfUnsanitized: true }), /Zero-Leak/, 'payload cru');
    }],
    ['CPF e nome entram nos termos proibidos mesmo sem o cofre', () => {
      const terms = collectAllSensitiveTerms({ ...mixed, vault: [] });
      assert(terms.includes(PERSON_CPF) && terms.includes(PERSON_NAME), 'CPF ou nome fora da lista');
    }],
  ]);
}
