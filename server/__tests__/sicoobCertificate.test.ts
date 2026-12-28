import { assert, assertEqual, assertRejects, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { CertificateError, openCertificate, selectCertificate } from '../integrations/sicoob/certificate.ts';
import { testCertificate } from './helpers/testCertificates.ts';

const PASSWORD = 'senha-ficticia-do-pfx';
const NOW = new Date();

async function failure(run: () => unknown): Promise<CertificateError> {
  try {
    await run();
  } catch (err) {
    assert(err instanceof CertificateError, `erro inesperado: ${(err as Error).message}`);
    return err as CertificateError;
  }
  throw new Error('deveria ter falhado');
}

const cases: TestCase[] = [
  ['certificado: abre o .pfx atual e o antigo e devolve certificado, chave e validade (010 CA1)', async () => {
    const fake = testCertificate();
    for (const legacy of [false, true]) {
      const opened = openCertificate(fake.pfx(PASSWORD, { legacy }), PASSWORD, NOW);
      assert(opened.certPem.startsWith('-----BEGIN CERTIFICATE-----'), 'certificado em PEM');
      assert(/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(opened.keyPem), 'chave em PEM');
      assert(/^\d{4}-\d{2}-\d{2}$/.test(opened.validUntil), `validade ${opened.validUntil}`);
    }
  }],
  ['certificado: senha errada tem mensagem própria, sem a senha nem a saída do openssl (010 CA6)', async () => {
    const err = await failure(() => openCertificate(testCertificate().pfx(PASSWORD), 'outra-senha-secreta', NOW));
    assertEqual(err.message, 'A senha do certificado não confere.', 'mensagem');
  }],
  ['certificado: arquivo que não é .pfx é recusado sem expor detalhes', async () => {
    const err = await failure(() => openCertificate(Buffer.from('isto não é um certificado'), PASSWORD, NOW));
    assert(/não parece ser um certificado/.test(err.message), err.message);
    assert(!/openssl|asn1|error:/i.test(err.message), 'sem saída técnica');
  }],
  ['certificado: vencido é recusado com a data (010 CA1)', async () => {
    const later = new Date(NOW.getTime() + 400 * 86_400_000);
    const err = await failure(() => openCertificate(testCertificate().pfx(PASSWORD), PASSWORD, later));
    assert(/venceu em \d{2}\/\d{2}\/\d{4}/.test(err.message), err.message);
  }],
  ['certificado: sem "Autenticação de Cliente" não serve para o banco (010 CA1)', async () => {
    const err = await failure(() => openCertificate(testCertificate({ clientAuth: false }).pfx(PASSWORD), PASSWORD, NOW));
    assert(/identificar no banco/.test(err.message), err.message);
  }],
  ['certificado: usa o certificado que combina com a chave e recusa quando nenhum combina', async () => {
    const mine = testCertificate();
    const other = testCertificate({ subject: 'Autoridade Ficticia' });
    const bundle = `${other.certPem}\n${mine.certPem}\n${mine.keyPem}`;
    assert(selectCertificate(bundle).certPem.startsWith(mine.certPem.trim()), 'o do titular vem primeiro');
    await assertRejects(() => Promise.resolve().then(() => selectCertificate(`${other.certPem}\n${mine.keyPem}`)), /não combina/, 'chave sem certificado');
  }],
];

export async function runSicoobCertificateTests(): Promise<TestCaseResult[]> {
  return runCases(cases);
}
