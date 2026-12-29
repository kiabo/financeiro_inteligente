import { createHash } from 'node:crypto';
import type { HistoryDeps } from '../history/historyRunner.ts';
import { MercadoPagoClient } from '../history/providerClients.ts';
import { SupabaseStatementStore } from '../history/statementStore.ts';
import type { MercadoPagoStatementDeps } from './statementRunner.ts';

export function createMercadoPagoStatementDeps(history: HistoryDeps): MercadoPagoStatementDeps {
  return {
    runs: history.runs,
    txStore: history.txStore,
    audit: history.audit,
    now: history.now,
    statements: new SupabaseStatementStore(),
    createSource: (apiKey) => new MercadoPagoClient(apiKey),
    loadCatalog: history.loadCatalog,
    hash: (text) => createHash('sha256').update(text).digest('hex'),
  };
}
