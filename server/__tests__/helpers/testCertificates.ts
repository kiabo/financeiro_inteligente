/** Certificados fictícios gerados na hora pelo `openssl` (nenhum arquivo real entra no repositório). */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface TestCertificate {
  certPem: string;
  keyPem: string;
  pfx(password: string, options?: { legacy?: boolean }): Buffer;
}

const folders: string[] = [];
process.on('exit', () => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

export function testCertificate(options: { subject?: string; clientAuth?: boolean; serverName?: string; days?: number } = {}): TestCertificate {
  const dir = mkdtempSync(join(tmpdir(), 'cert-teste-'));
  const usage = options.serverName ? 'serverAuth' : options.clientAuth === false ? 'emailProtection' : 'clientAuth';
  const extra = ['-addext', `extendedKeyUsage=${usage}`, ...(options.serverName ? ['-addext', `subjectAltName=DNS:${options.serverName}`] : [])];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', String(options.days ?? 365),
    '-subj', `/CN=${options.subject ?? 'Empresa Ficticia'}`, ...extra, '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
  const certPem = readFileSync(join(dir, 'cert.pem'), 'utf8');
  const keyPem = readFileSync(join(dir, 'key.pem'), 'utf8');
  const made = new Map<string, Buffer>();
  folders.push(dir);
  return {
    certPem,
    keyPem,
    pfx(password, { legacy = false } = {}) {
      const cacheKey = `${legacy}:${password}`;
      let buffer = made.get(cacheKey);
      if (!buffer) {
        buffer = execFileSync('openssl', ['pkcs12', '-export', ...(legacy ? ['-legacy'] : []), '-inkey', join(dir, 'key.pem'),
          '-in', join(dir, 'cert.pem'), '-passout', 'env:SENHA_TESTE'], { env: { ...process.env, SENHA_TESTE: password } });
        made.set(cacheKey, buffer);
      }
      return buffer;
    },
  };
}
