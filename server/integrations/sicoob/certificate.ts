import { spawnSync } from 'node:child_process';
import { createPrivateKey, X509Certificate } from 'node:crypto';

/**
 * Certificado A1 do titular (spec 010): abre o `.pfx` pela entrada padrão do `openssl`, sem arquivo temporário.
 * Nada do `openssl` (nem a senha) vai para mensagem de erro ou log: a chave só existe em memória
 * até ser cifrada.
 */

export class CertificateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CertificateError';
  }
}

export interface OpenedCertificate {
  /** Certificado do titular primeiro, depois a cadeia */
  certPem: string;
  keyPem: string;
  /** AAAA-MM-DD */
  validUntil: string;
}

export const MAX_CERTIFICATE_BYTES = 100 * 1024;
const CLIENT_AUTH = '1.3.6.1.5.5.7.3.2';
const UNREADABLE = 'O arquivo enviado não parece ser um certificado A1 (.pfx ou .p12).';

/** Do texto PEM (certificados e chave), separa o certificado que pertence à chave. */
export function selectCertificate(pem: string): OpenedCertificate {
  const certs = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
  const keyPem = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/.exec(pem)?.[0];
  if (!keyPem || certs.length === 0) throw new CertificateError(UNREADABLE);
  const key = createPrivateKey(keyPem);
  const own = certs.find((c) => new X509Certificate(c).checkPrivateKey(key));
  if (!own) throw new CertificateError('A chave do arquivo não combina com o certificado.');
  return {
    certPem: [own, ...certs.filter((c) => c !== own)].join('\n'),
    keyPem,
    validUntil: new Date(new X509Certificate(own).validTo).toISOString().slice(0, 10),
  };
}

function toPem(pfx: Buffer, password: string): string {
  let errors = '';
  // Arquivos antigos usam cifras que o OpenSSL 3 só abre com -legacy
  for (const extra of [[], ['-legacy']]) {
    const result = spawnSync('openssl', ['pkcs12', '-nodes', '-passin', 'env:PFX_PASSWORD', ...extra], {
      input: pfx,
      // Só o necessário: os segredos do servidor não vão para o processo filho
      env: { PATH: process.env.PATH ?? '', PFX_PASSWORD: password },
      encoding: 'utf8',
      timeout: 15_000,
    });
    if (result.error) throw new Error('O servidor não conseguiu abrir certificados (openssl indisponível).');
    if (result.status === 0 && /PRIVATE KEY/.test(result.stdout)) return result.stdout;
    errors += result.stderr;
  }
  throw new CertificateError(/mac verify|invalid password/i.test(errors) ? 'A senha do certificado não confere.' : UNREADABLE);
}

export function openCertificate(pfx: Buffer, password: string, now: Date): OpenedCertificate {
  if (pfx.length === 0 || pfx.length > MAX_CERTIFICATE_BYTES) throw new CertificateError(UNREADABLE);
  const opened = selectCertificate(toPem(pfx, password));
  const certificate = new X509Certificate(opened.certPem);
  if (new Date(certificate.validTo) < now) {
    throw new CertificateError(`Este certificado venceu em ${opened.validUntil.split('-').reverse().join('/')}.`);
  }
  // Em `keyUsage` o Node devolve os usos estendidos
  if (!certificate.keyUsage?.includes(CLIENT_AUTH)) {
    throw new CertificateError('Este certificado não serve para se identificar no banco (falta "Autenticação de Cliente").');
  }
  return opened;
}
