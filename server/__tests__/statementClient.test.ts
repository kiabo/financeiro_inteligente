import { assert, assertEqual, assertRejects, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { AsaasClient, ProviderAuthError, ProviderRequestError } from '../integrations/history/providerClients.ts';

const KEY = '$aact_prod_CHAVE_DE_EXEMPLO_123';
const eq = <T>(actual: T, expected: T) => assertEqual(actual, expected, 'valor inesperado');

function fakeHttp(replies: Array<{ status?: number; body?: unknown }>) {
  const calls: Array<{ url: URL; method: string }> = [];
  return {
    calls,
    client: new AsaasClient(KEY, {
      fetchImpl: async (url: string, init: { method: 'GET' }) => {
        calls.push({ url: new URL(url), method: init.method });
        const reply = replies[Math.min(calls.length - 1, replies.length - 1)]!;
        return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 });
      },
      sleep: async () => undefined,
    }),
  };
}

const entry = (over: Record<string, unknown> = {}) => ({
  object: 'financialTransaction', id: 'ftn_1', value: -1.5, balance: 10, type: 'PAYMENT_FEE', date: '2026-12-05',
  description: 'Taxa de exemplo', paymentId: 'pay_1', transferId: null, ...over,
});

const cases: TestCase[] = [
  ['extrato: pede a página em ordem crescente, com datas, e devolve só os campos usados (CA1)', async () => {
    const http = fakeHttp([{ body: { data: [entry()], hasMore: true } }]);
    const page = await http.client.listStatement({ start: '2026-12-01', end: '2026-12-31', offset: 25 });
    const q = http.calls[0]!.url.searchParams;
    eq(http.calls[0]!.url.pathname, '/v3/financialTransactions');
    eq([q.get('startDate'), q.get('finishDate'), q.get('order'), q.get('offset'), q.get('limit')].join(','), '2026-12-01,2026-12-31,asc,25,25');
    eq(page.hasMore, true);
    eq(JSON.stringify(page.items[0]), JSON.stringify({
      id: 'ftn_1', value: -1.5, balance: 10, type: 'PAYMENT_FEE', date: '2026-12-05', description: 'Taxa de exemplo', paymentId: 'pay_1',
    }));
    eq(http.calls[0]!.method, 'GET');
  }],
  ['extrato: linha sem id, data ou valor interrompe em vez de ser descartada', async () => {
    for (const bad of [{ id: '' }, { date: 'ontem' }, { value: 'x' }]) {
      const http = fakeHttp([{ body: { data: [entry(bad)], hasMore: false } }]);
      await assertRejects(() => http.client.listStatement({ start: '2026-12-01', end: '2026-12-31', offset: 0 }), /Resposta inesperada/, 'linha inválida');
    }
  }],
  ['extrato: CPF e CNPJ na descrição são mascarados antes de qualquer uso (CA12)', async () => {
    const description = 'Pix para Pessoa Exemplo 12345678909 e Empresa 12.345.678/0001-90, pedido 1234567890';
    const http = fakeHttp([{ body: { data: [entry({ description })], hasMore: false } }]);
    const page = await http.client.listStatement({ start: '2026-12-01', end: '2026-12-31', offset: 0 });
    eq(page.items[0]!.description, 'Pix para Pessoa Exemplo *** e Empresa ***, pedido 1234567890');
  }],
  ['cobrança e cliente: só o necessário, sem documento, e-mail ou telefone (CA12)', async () => {
    const http = fakeHttp([
      { body: { id: 'pay_1', status: 'RECEIVED', value: 10, netValue: 9, customer: 'cus_1', description: 'x', creditCard: { number: '1' }, pixTransaction: 'y' } },
      { body: { id: 'cus_1', name: ' Cliente Exemplo ', cpfCnpj: '00000000000', email: 'a@b.c', mobilePhone: '11' } },
    ]);
    const payment = await http.client.getPayment('pay_1');
    assert(!('creditCard' in payment) && !('pixTransaction' in payment), 'campos extras descartados');
    eq(payment.customer, 'cus_1');
    eq(await http.client.getCustomerName('cus_1'), 'Cliente Exemplo');
    eq(http.calls.map((c) => c.url.pathname).join(','), '/v3/payments/pay_1,/v3/customers/cus_1');
  }],
  ['chave recusada ou sem permissão vira erro de acesso, sem a chave; cobrança inexistente não é retomável (CA11)', async () => {
    const denied = fakeHttp([{ status: 403 }]);
    try {
      await denied.client.listStatement({ start: '2026-12-01', end: '2026-12-31', offset: 0 });
      throw new Error('era esperado erro');
    } catch (err) {
      assert(err instanceof ProviderAuthError && !err.message.includes('CHAVE_DE_EXEMPLO'), String(err));
    }
    const missing = fakeHttp([{ status: 404 }]);
    try {
      await missing.client.getPayment('pay_x');
      throw new Error('era esperado erro');
    } catch (err) {
      assert(err instanceof ProviderRequestError && err.resumable === false, String(err));
    }
  }],
];

export const runStatementClientTests = (): Promise<TestCaseResult[]> => runCases(cases);
