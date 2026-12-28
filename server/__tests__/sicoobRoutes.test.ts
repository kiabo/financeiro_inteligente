import express from 'express';
import type { AddressInfo } from 'node:net';
import { assert, assertEqual, assertRejects, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { ProviderAuthError } from '../integrations/history/providerClients.ts';
import { assertSicoobPatch } from '../integrations/sicoob/sicoobConnection.ts';
import { openSicoobCredentials } from '../integrations/sicoob/sicoobCredentials.ts';
import { createSicoobRouter, type SicoobConnectionStore } from '../integrations/sicoob/sicoobRoutes.ts';
import { testCertificate } from './helpers/testCertificates.ts';

const eq = <T>(actual: T, expected: T) => assertEqual(actual, expected, 'valor inesperado');
const KEY_HEX = '11'.repeat(32);
const CLIENT_ID = '0f0f0f0f-1111-2222-3333-444444444444';
const ACCOUNT_NUMBER = '9876543';
const PASSWORD = 'senha-ficticia-do-pfx';

type Row = Awaited<ReturnType<SicoobConnectionStore['insert']>>;

function memoryStore() {
  const rows: Row[] = [];
  const writes: string[] = [];
  const store: SicoobConnectionStore = {
    getAccount: async (tenantId, id) => (tenantId === 'user-1' && id === 'acc-s' ? { id, company_id: 'comp-1' } : null),
    insert: async (row) => {
      writes.push('insert');
      const created = { ...row, id: `conn-${rows.length + 1}` } as Row;
      rows.push(created);
      return created;
    },
    get: async (tenantId, id) => rows.find((r) => r.id === id && r.tenant_id === tenantId) ?? null,
    update: async (tenantId, id, patch) => {
      writes.push('update');
      return Object.assign(rows.find((r) => r.id === id && r.tenant_id === tenantId)!, patch);
    },
  };
  return { store, rows, writes };
}

interface Server {
  call(method: string, path: string, body?: unknown): Promise<{ status: number; text: string; json: Record<string, unknown> }>;
  memory: ReturnType<typeof memoryStore>;
  audits: string[];
  bank: { fails: boolean; calls: number };
}

async function withServer(run: (server: Server) => Promise<void>, user = 'user-1'): Promise<void> {
  const previous = process.env.CREDENTIALS_ENCRYPTION_KEY;
  process.env.CREDENTIALS_ENCRYPTION_KEY = KEY_HEX;
  const memory = memoryStore();
  const audits: string[] = [];
  const bank = { fails: false, calls: 0 };
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(
    '/api',
    createSicoobRouter({
      store: memory.store,
      authenticate: (req, _res, next) => {
        (req as unknown as { authUser: unknown }).authUser = { id: (req.headers['x-user'] as string) ?? user, email: 'x@teste.local', aal: 'aal2', sandbox: false };
        next();
      },
      audit: async (_t, action) => { audits.push(action); },
      createClient: () => ({
        balance: async () => {
          bank.calls += 1;
          if (bank.fails) throw new ProviderAuthError('O banco recusou o acesso.');
          return { balance: 1 };
        },
      }),
      isReady: () => true,
    })
  );
  const server = app.listen(0);
  try {
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/integrations/connections`;
    await run({
      memory,
      audits,
      bank,
      call: async (method, path, body) => {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (path.startsWith('@')) {
          const [who, rest] = path.slice(1).split(' ');
          headers['x-user'] = who!;
          path = rest!;
        }
        const res = await fetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
        const text = await res.text();
        return { status: res.status, text, json: JSON.parse(text) as Record<string, unknown> };
      },
    });
  } finally {
    server.close();
    if (previous === undefined) delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    else process.env.CREDENTIALS_ENCRYPTION_KEY = previous;
  }
}

const certificate = testCertificate();
const form = (over: Record<string, unknown> = {}) => ({
  label: 'Sicoob teste', company_id: 'comp-1', account_id: 'acc-s', client_id: CLIENT_ID, account_number: '987.654-3',
  certificate_base64: certificate.pfx(PASSWORD).toString('base64'), certificate_password: PASSWORD, ...over,
});

/** Nada do que é segredo pode aparecer numa resposta */
function assertNoSecrets(text: string): void {
  for (const secret of [CLIENT_ID, ACCOUNT_NUMBER, PASSWORD, 'PRIVATE KEY', 'BEGIN CERTIFICATE', 'credentials_encrypted']) {
    assert(!text.includes(secret), `resposta não pode conter: ${secret.slice(0, 12)}`);
  }
}

const cases: TestCase[] = [
  ['Sicoob: cadastrar guarda cifrado e devolve só validade e final da conta (010 CA1, CA6)', () =>
    withServer(async ({ call, memory, audits }) => {
      const res = await call('POST', '/sicoob', form());
      eq(res.status, 201);
      assertNoSecrets(res.text);
      const connection = res.json.connection as Record<string, any>;
      eq(connection.provider, 'sicoob');
      eq(connection.webhook_url, null);
      eq(connection.api_key_configured, true);
      eq(connection.config.account_last4, '6543');
      assert(/^\d{4}-\d{2}-\d{2}$/.test(connection.config.cert_valid_until), 'validade');
      const saved = openSicoobCredentials(memory.rows[0]!)!;
      eq(saved.accountNumber, ACCOUNT_NUMBER);
      eq(saved.clientId, CLIENT_ID);
      assert(saved.keyPem.includes('PRIVATE KEY'), 'chave guardada cifrada');
      assert(!JSON.stringify(memory.rows[0]).includes(PASSWORD), 'senha não é guardada');
      eq(audits.join(), 'integration.connected');
    })],
  ['Sicoob: senha errada, client id, conta ou empresa errados não gravam nada (010 CA6)', () =>
    withServer(async ({ call, memory }) => {
      for (const over of [
        { certificate_password: 'errada' }, { certificate_base64: '' }, { client_id: 'x' }, { account_number: 'abc' },
        { company_id: 'comp-2' }, { account_id: 'outra' }, { label: '' },
      ]) {
        const res = await call('POST', '/sicoob', form(over));
        eq(res.status, 400);
        assertNoSecrets(res.text);
      }
      eq(memory.writes.length, 0);
    })],
  ['Sicoob: Testar consulta o banco e não grava nada; recusa vira mensagem (010 CA1)', () =>
    withServer(async ({ call, memory, audits, bank }) => {
      await call('POST', '/sicoob', form());
      const ok = await call('POST', '/conn-1/sicoob/test');
      eq(ok.status, 200);
      eq(ok.text, '{"ok":true}');
      bank.fails = true;
      const refused = await call('POST', '/conn-1/sicoob/test');
      eq(refused.status, 400);
      eq(refused.json.error as string, 'O banco recusou o acesso.');
      eq(bank.calls, 2);
      eq(memory.writes.join(), 'insert');
      eq(audits.length, 1);
    })],
  ['Sicoob: outro titular não testa nem troca o certificado', () =>
    withServer(async ({ call, memory, bank }) => {
      await call('POST', '/sicoob', form());
      eq((await call('POST', '@user-2 /conn-1/sicoob/test')).status, 404);
      eq((await call('PUT', '@user-2 /conn-1/sicoob', { account_number: '111' })).status, 404);
      eq(bank.calls, 0);
      eq(memory.writes.join(), 'insert');
    })],
  ['Sicoob: trocar certificado mantém o que não foi informado (010 CA1)', () =>
    withServer(async ({ call, memory }) => {
      await call('POST', '/sicoob', form());
      const before = openSicoobCredentials(memory.rows[0]!)!;
      const next = testCertificate({ days: 30 });
      const res = await call('PUT', '/conn-1/sicoob', { certificate_base64: next.pfx('outra').toString('base64'), certificate_password: 'outra' });
      eq(res.status, 200);
      assertNoSecrets(res.text);
      const after = openSicoobCredentials(memory.rows[0]!)!;
      eq(after.clientId, before.clientId);
      eq(after.accountNumber, before.accountNumber);
      assert(after.certPem !== before.certPem, 'certificado novo');
      eq((await call('PUT', '/conn-1/sicoob', {})).status, 400);
    })],
  ['Sicoob: a edição comum não mexe nos dados do banco', async () => {
    assertSicoobPatch({ label: 'Novo nome', status: 'paused' });
    for (const body of [{ config: {} }, { api_access_token: 'x' }, { signing_secret: 'x' }, { rotate_url: true }, { account_id: 'a' }]) {
      await assertRejects(() => assertSicoobPatch(body), /Trocar certificado/, `recusar ${Object.keys(body)[0]}`);
    }
  }],
];

export const runSicoobRoutesTests = (): Promise<TestCaseResult[]> => runCases(cases);
