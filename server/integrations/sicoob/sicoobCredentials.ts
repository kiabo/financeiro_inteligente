import { decryptSecret, encryptSecret } from '../../crypto/secretBox.ts';
import type { SicoobCredentials } from './sicoobClient.ts';

/**
 * Credenciais do Sicoob no campo cifrado da conexão (AES-256-GCM, AAD = tenant).
 * O `.pfx` e a senha não são guardados: só o par em PEM. Nada daqui volta ao navegador.
 */

export function sealSicoobCredentials(credentials: SicoobCredentials, tenantId: string, key?: Buffer): string {
  const value = JSON.stringify({
    client_id: credentials.clientId,
    account_number: credentials.accountNumber,
    cert_pem: credentials.certPem,
    key_pem: credentials.keyPem,
  });
  return key ? encryptSecret(value, tenantId, key) : encryptSecret(value, tenantId);
}

export function openSicoobCredentials(
  connection: { tenant_id: string; credentials_encrypted?: string | null },
  key?: Buffer
): SicoobCredentials | null {
  if (!connection.credentials_encrypted) return null;
  const raw = JSON.parse(
    key ? decryptSecret(connection.credentials_encrypted, connection.tenant_id, key) : decryptSecret(connection.credentials_encrypted, connection.tenant_id)
  ) as Record<string, string | undefined>;
  if (!raw.client_id || !raw.account_number || !raw.cert_pem || !raw.key_pem) return null;
  return { clientId: raw.client_id, accountNumber: raw.account_number, certPem: raw.cert_pem, keyPem: raw.key_pem };
}
