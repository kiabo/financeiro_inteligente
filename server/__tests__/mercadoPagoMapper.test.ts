import { assert, assertEqual, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { mapMercadoPagoMovements, type MercadoPagoMovement } from '../integrations/mercadopago/mapper.ts';
import { OWN, moneyIn, pixSent, purchase, sale } from './helpers/mercadoPagoPayments.ts';

const TODAY = '2026-12-29';
const eq = <V>(actual: V, expected: V, what = 'valor') => assertEqual(actual, expected, what);
const map = (payment: Record<string, unknown>): MercadoPagoMovement[] => {
  const out = mapMercadoPagoMovements(payment, OWN, TODAY);
  assert(out !== null, 'direção reconhecida');
  return out;
};
const one = (payment: Record<string, unknown>) => {
  const out = map(payment);
  eq(out.length, 1, 'uma linha');
  return out[0]!;
};

const cases: TestCase[] = [
  ['compra com o saldo sai pelo total pago, com IOF, na data de criação (CA1, CA5)', () => {
    const line = one(purchase(1, '2026-05-07', 148.06, 5.18, { date_approved: '2026-05-09T10:00:00.000-03:00', money_release_date: '2026-05-09T10:00:00.000-03:00' }));
    eq(line.key, 'mercadopago:1');
    eq(line.date, '2026-05-07', 'data do extrato');
    eq(line.amount, -153.24);
    eq(line.operationType, 'purchase');
    eq(line.action, 'queue');
    eq(line.description, 'Assinatura de Exemplo');
    eq(line.paymentRef, null);
  }],
  ['sem o total pago, soma o valor e o que foi cobrado do pagador', () => {
    eq(one(purchase(1, '2026-05-07', 100, 3.5, { transaction_details: {} })).amount, -103.5);
  }],
  ['Pix enviado e transferência ficam na fila, com o favorecido quando vem (CA5)', () => {
    const line = one(pixSent(2, '2026-06-03', 20));
    eq([line.amount, line.operationType, line.action, line.description, line.counterparty].join('|'), '-20|pix_sent|queue|Pix enviado|Favorecido Exemplo');
    eq(one({ ...pixSent(3, '2026-06-03', 20), payment_method_id: 'ted' }).operationType, 'transfer');
  }],
  ['dinheiro que entra de outro banco não é venda: transferência na fila (CA5)', () => {
    const line = one(moneyIn(4, '2026-05-04', 50));
    eq([line.amount, line.operationType, line.action, line.description].join('|'), '50|transfer|transfer_in|Pix recebido');
    // depósito na própria conta
    eq(one({ ...moneyIn(5, '2026-05-04', 50), point_of_interaction: undefined, operation_type: 'account_fund' }).action, 'transfer_in');
  }],
  ['venda: líquido na linha, bruto e taxa à parte, na data de liberação (CA4)', () => {
    const line = one(sale(6, '2026-10-20', 100, 3.99, { money_release_date: '2026-10-24T10:00:00.000-03:00' }));
    eq([line.date, line.amount, line.operationType, line.action, line.paymentRef].join('|'), '2026-10-24|96.01|charge_receipt|sale|6');
    eq(JSON.stringify(line.sale), JSON.stringify({ gross: 100, fee: 3.99 }));
    eq(line.counterparty, 'Cliente Secreto');
  }],
  ['venda ainda não liberada não entra (é "a receber")', () => {
    eq(map(sale(7, '2026-12-20', 100, 0, { money_release_status: 'pending', money_release_date: '2027-01-20T10:00:00.000-03:00' })).length, 0);
    eq(map(sale(8, '2026-12-20', 100, 0, { money_release_status: undefined, money_release_date: '2027-01-20T10:00:00.000-03:00' })).length, 0);
  }],
  ['o que não altera o saldo fica fora: cartão, boleto e pagamento não aprovado', () => {
    for (const type of ['credit_card', 'debit_card', 'prepaid_card', 'ticket', 'atm']) {
      eq(map(purchase(9, '2026-05-07', 10, 0, { payment_type_id: type })).length, 0, type);
    }
    for (const status of ['pending', 'rejected', 'cancelled', 'in_process', 'authorized']) {
      eq(map(purchase(9, '2026-05-07', 10, 0, { status })).length, 0, status);
    }
  }],
  ['estorno vira linha própria, com o sinal contrário, por estorno (CA5)', () => {
    const out = map(sale(10, '2026-05-10', 100, 5, {
      status: 'approved',
      transaction_amount_refunded: 30,
      refunds: [{ id: 501, amount: 10, date_created: '2026-05-12T10:00:00.000-03:00' }, { id: 502, amount: 20, date_created: '2026-05-15T10:00:00.000-03:00' }],
    }));
    eq(out.map((m) => `${m.key}|${m.date}|${m.amount}|${m.action}`).join(' '), 'mercadopago:10|2026-05-10|95|sale mercadopago:10:refund:501|2026-05-12|-10|refund mercadopago:10:refund:502|2026-05-15|-20|refund');
    eq(out[1]!.operationType, 'refund');
    eq(out[1]!.paymentRef, '10');
    eq(out[1]!.description, 'Estorno: Venda de Exemplo');
  }],
  ['compra estornada: o dinheiro volta; chargeback sem detalhe usa o valor total', () => {
    const back = map(purchase(11, '2026-05-07', 40, 0, { status: 'refunded', transaction_amount_refunded: 40, date_last_updated: '2026-05-20T10:00:00.000-03:00' }));
    eq(back.map((m) => `${m.date}|${m.amount}`).join(' '), '2026-05-07|-40 2026-05-20|40');
    const charged = map(sale(12, '2026-05-07', 80, 0, { status: 'charged_back', date_last_updated: '2026-06-01T10:00:00.000-03:00' }));
    eq(charged.map((m) => `${m.key}|${m.amount}`).join(' '), 'mercadopago:12|80 mercadopago:12:refund|-80');
  }],
  ['sem saber se entrou ou saiu, não inventa', () => {
    eq(mapMercadoPagoMovements({ ...purchase(13, '2026-05-07', 10), payer_id: 1, collector: { id: 2 } }, OWN, TODAY), null);
  }],
  ['documento, e-mail e id de pessoa não saem do mapeador (CA9)', () => {
    const lines = [
      ...map(sale(14, '2026-05-07', 10, 0, { description: 'Pedido de 123.456.789-01 alguem@exemplo.com' })),
      ...map(moneyIn(15, '2026-05-07', 10)),
      ...map(purchase(16, '2026-05-07', 10)),
    ];
    const text = JSON.stringify(lines);
    for (const secret of ['123.456.789-01', '12345678901', '99888777000166', '11222333000181', '@exemplo.com']) {
      assert(!text.includes(secret), `não pode conter ${secret}`);
    }
  }],
];

export const runMercadoPagoMapperTests = (): Promise<TestCaseResult[]> => runCases(cases);
