import { assert, assertEqual, assertRejects, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { MERCADOPAGO_SEARCH_READS, MercadoPagoClient, ProviderAuthError } from '../integrations/history/providerClients.ts';

const KEY = 'APP_USR-123-456-abc-777';

function client(handler: (url: URL) => { status?: number; body?: unknown }) {
  const calls: Array<{ method: string; url: URL; auth: string }> = [];
  const instance = new MercadoPagoClient(KEY, {
    minIntervalMs: 0,
    sleep: async () => undefined,
    fetchImpl: async (url, init) => {
      const parsed = new URL(url);
      calls.push({ method: init.method, url: parsed, auth: init.headers.Authorization ?? '' });
      const { status = 200, body = {} } = handler(parsed);
      return new Response(JSON.stringify(body), { status });
    },
  });
  return { instance, calls };
}

const cases: TestCase[] = [
  ['consulta por data da última atualização, só com GET (011 CA8)', async () => {
    const { instance, calls } = client(() => ({ body: { results: [{ id: 1 }], paging: { total: 1 } } }));
    const page = await instance.searchUpdated({ start: '2026-05-01', end: '2026-05-31', offset: 0 });
    assertEqual(page.items.length, 1, 'itens');
    assertEqual(page.hasMore, false, 'sem mais páginas');
    const { method, url, auth } = calls[0]!;
    assertEqual(method, 'GET', 'método');
    assertEqual(url.pathname, '/v1/payments/search', 'endereço');
    assertEqual(url.searchParams.get('range'), 'date_last_updated', 'intervalo');
    assertEqual(url.searchParams.get('begin_date'), '2026-05-01T00:00:00.000-03:00', 'início');
    assertEqual(url.searchParams.get('end_date'), '2026-05-31T23:59:59.999-03:00', 'fim');
    assertEqual(auth, `Bearer ${KEY}`, 'chave só no cabeçalho');
    assert(!url.toString().includes(KEY), 'chave fora do endereço');
  }],
  ['a consulta que responde só com parte: as leituras são juntadas (011 CA1)', async () => {
    const all = [{ id: 1, date_created: '2026-02-02' }, { id: 2, date_created: '2026-02-09' }, { id: 3, date_created: '2026-02-16' }];
    let read = 0;
    const { instance, calls } = client(() => {
      const results = read++ === 3 ? all : [all[1]];
      return { body: { results, paging: { total: results.length } } };
    });
    const page = await instance.searchUpdated({ start: '2026-02-01', end: '2026-02-28', offset: 0 });
    assertEqual(page.items.map((i) => i.id).join(','), '1,2,3', 'todos, uma vez cada, em ordem de criação');
    assertEqual(page.total, 3, 'o maior total visto');
    assertEqual(page.advance, 3, 'avanço pela maior leitura, não pela soma');
    assertEqual(calls.length, MERCADOPAGO_SEARCH_READS, 'leituras');
    assert(calls.every((c) => c.method === 'GET'), 'só leitura');
  }],
  ['detalhe do pagamento (para os estornos)', async () => {
    const { instance, calls } = client(() => ({ body: { id: 9, refunds: [] } }));
    assertEqual((await instance.getPayment('9')).id, 9, 'pagamento');
    assertEqual(`${calls[0]!.method} ${calls[0]!.url.pathname}`, 'GET /v1/payments/9', 'consulta');
  }],
  ['chave recusada: mensagem clara, sem a chave (011 CA8)', async () => {
    const { instance } = client(() => ({ status: 401 }));
    await assertRejects(() => instance.searchUpdated({ start: '2026-05-01', end: '2026-05-31', offset: 0 }), /recusou o access token/, 'mensagem');
    try {
      await instance.getPayment('9');
    } catch (err) {
      assert(err instanceof ProviderAuthError && !err.message.includes(KEY), 'sem a chave');
    }
  }],
];

export const runMercadoPagoClientTests = (): Promise<TestCaseResult[]> => runCases(cases);
