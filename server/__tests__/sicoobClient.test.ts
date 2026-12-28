import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { assert, assertEqual, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { ProviderAuthError, ProviderError, ProviderRateLimitError } from '../integrations/history/providerClients.ts';
import { SICOOB_API_URL, SICOOB_AUTH_URL, SicoobClient } from '../integrations/sicoob/sicoobClient.ts';
import { testCertificate } from './helpers/testCertificates.ts';

const CLIENT_ID = 'client-id-ficticio-secreto';
const ACCOUNT = '987654';
const eq = <T>(actual: T, expected: T) => assertEqual(actual, expected, 'valor inesperado');

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
interface Call { method: string; path: string; query: URLSearchParams; headers: Record<string, string>; body: string; hasCertificate: boolean }

/** Banco falso que só aceita quem apresenta o certificado do titular. */
async function withBank(replies: (call: Call) => Reply, run: (client: SicoobClient, calls: Call[], waits: number[]) => Promise<void>): Promise<void> {
  const server = testCertificate({ serverName: 'localhost' });
  const holder = testCertificate();
  const calls: Call[] = [];
  const bank = https.createServer({ key: server.keyPem, cert: server.certPem, requestCert: true, rejectUnauthorized: true, ca: holder.certPem }, (req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'https://localhost');
      const call: Call = {
        method: req.method ?? '', path: url.pathname, query: url.searchParams, body,
        headers: req.headers as Record<string, string>,
        hasCertificate: Boolean((req.socket as import('node:tls').TLSSocket).getPeerCertificate()?.subject),
      };
      calls.push(call);
      const reply = replies(call);
      res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json', ...reply.headers });
      res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => bank.listen(0, '127.0.0.1', resolve));
  const base = `https://localhost:${(bank.address() as AddressInfo).port}`;
  const waits: number[] = [];
  const client = new SicoobClient(
    { clientId: CLIENT_ID, accountNumber: ACCOUNT, certPem: holder.certPem, keyPem: holder.keyPem },
    { authUrl: `${base}/token`, apiUrl: `${base}/cc`, ca: server.certPem, serverIp: '192.0.2.10', sleep: async (ms) => { waits.push(ms); } }
  );
  try {
    await run(client, calls, waits);
  } finally {
    bank.close();
  }
}

async function failureOf(run: () => Promise<unknown>): Promise<ProviderError> {
  try {
    await run();
  } catch (err) {
    assert(err instanceof ProviderError, `erro inesperado: ${(err as Error).message}`);
    const message = (err as Error).message;
    for (const secret of [CLIENT_ID, ACCOUNT, 'token-ficticio', 'PRIVATE KEY', 'corpo-do-banco']) {
      assert(!message.includes(secret), `a mensagem não pode conter ${secret}`);
    }
    return err as ProviderError;
  }
  throw new Error('deveria ter falhado');
}

const onToken = (call: Call, other: Reply): Reply => (call.path === '/token' ? { body: { access_token: 'token-ficticio', expires_in: 300 } } : other);

const cases: TestCase[] = [
  ['Sicoob: endereços fixos do banco', () => {
    eq(SICOOB_AUTH_URL, 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token');
    eq(SICOOB_API_URL, 'https://api.sicoob.com.br/conta-corrente/v4');
  }],
  ['Sicoob: um token só de consulta e depois só GET, sempre com o certificado (010 CA1, CA6)', async () => {
    await withBank((call) => onToken(call, { body: call.path.endsWith('/saldo') ? { resultado: { saldo: '1234.50' } } : { transacoes: [{ transactionId: 'a' }] } }), async (client, calls) => {
      eq((await client.balance()).balance, 1234.5);
      const statement = await client.statement({ year: 2026, month: 3, startDay: 1, endDay: 31 });
      assert(statement.available && statement.entries.length === 1, 'extrato lido');
      eq(calls.map((c) => `${c.method} ${c.path}`).join(' | '), 'POST /token | GET /cc/saldo | GET /cc/extrato/3/2026');
      const form = new URLSearchParams(calls[0]!.body);
      eq(form.get('grant_type'), 'client_credentials');
      eq(form.get('scope'), 'cco_consulta openid');
      assert(calls.every((c) => c.hasCertificate), 'certificado em todas as chamadas');
      eq(calls[2]!.headers.client_id, CLIENT_ID);
      eq(calls[2]!.headers.authorization, 'Bearer token-ficticio');
      eq(calls[2]!.query.get('diaInicial'), '01');
      eq(calls[2]!.query.get('diaFinal'), '31');
      eq(calls[2]!.query.get('numeroContaCorrente'), ACCOUNT);
    });
  }],
  ['Sicoob: token recusado diz o que conferir, sem segredo nem resposta do banco (010 CA1, CA6)', async () => {
    await withBank(() => ({ status: 401, body: { error: 'corpo-do-banco' } }), async (client) => {
      const err = await failureOf(() => client.balance());
      assert(err instanceof ProviderAuthError, 'erro de acesso');
      assert(/client id/.test(err.message), err.message);
    });
  }],
  ['Sicoob: consulta recusada cita o endereço do servidor e a API (010 CA1)', async () => {
    await withBank((call) => onToken(call, { status: 401, body: { moreInformation: 'corpo-do-banco' } }), async (client) => {
      const err = await failureOf(() => client.balance());
      assert(err instanceof ProviderAuthError, 'erro de acesso');
      assert(err.message.includes('192.0.2.10') && /Conta Corrente/.test(err.message), err.message);
    });
  }],
  ['Sicoob: no limite de consultas espera e tenta de novo; esgotado, dá para retomar', async () => {
    let tries = 0;
    const once = (call: Call): Reply => {
      if (call.path === '/token') return onToken(call, {});
      return (tries += 1) === 1 ? { status: 429, headers: { 'Retry-After': '7' } } : { body: { saldo: 1 } };
    };
    await withBank(once, async (client, _calls, waits) => {
      eq((await client.balance()).balance, 1);
      assert(waits.includes(7000), 'esperou o tempo pedido');
    });
    await withBank((call) => onToken(call, { status: 429 }), async (client) => {
      const err = await failureOf(() => client.balance());
      assert(err instanceof ProviderRateLimitError && err.resumable, 'retomável');
    });
  }],
  ['Sicoob: mês sem extrato não é erro; resposta estranha é', async () => {
    await withBank((call) => onToken(call, { status: 400, body: { errors: [{ detail: 'Extrato não disponível para o período' }] } }), async (client) => {
      eq((await client.statement({ year: 2020, month: 1, startDay: 1, endDay: 31 })).available, false);
    });
    await withBank((call) => onToken(call, { body: { outra: 'coisa' } }), async (client) => {
      const err = await failureOf(() => client.statement({ year: 2026, month: 1, startDay: 1, endDay: 31 }));
      assert(/Resposta inesperada/.test(err.message), err.message);
    });
  }],
];

export async function runSicoobClientTests(): Promise<TestCaseResult[]> {
  return runCases(cases);
}
