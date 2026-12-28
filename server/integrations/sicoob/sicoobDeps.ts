import { createHash } from 'node:crypto';
import { HistoryRunError, type HistoryDeps } from '../history/historyRunner.ts';
import { SupabaseStatementStore } from '../history/statementStore.ts';
import type { IntegrationConnectionRow } from '../webhooks/webhookCore.ts';
import { SicoobClient } from './sicoobClient.ts';
import { openSicoobCredentials } from './sicoobCredentials.ts';
import type { SicoobDeps } from './sicoobRunner.ts';

/** Cliente do banco para uma conexão; a credencial só é decifrada aqui e não sai do servidor. */
export function createSicoobClient(connection: Pick<IntegrationConnectionRow, 'tenant_id' | 'credentials_encrypted'>): SicoobClient {
  const credentials = openSicoobCredentials(connection);
  if (!credentials) throw new HistoryRunError('Envie o certificado desta conexão antes de consultar o banco.', 400);
  return new SicoobClient(credentials, { serverIp: (process.env.SERVER_PUBLIC_IP ?? '').trim() || undefined });
}

export function createSicoobDeps(history: HistoryDeps): SicoobDeps {
  return {
    runs: history.runs,
    audit: history.audit,
    now: history.now,
    statements: new SupabaseStatementStore(),
    createSicoobSource: createSicoobClient,
    hash: (text) => createHash('sha256').update(text).digest('hex'),
  };
}
