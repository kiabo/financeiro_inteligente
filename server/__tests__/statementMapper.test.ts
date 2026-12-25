import { assert, assertEqual, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { counterpartyFromDescription, mapAsaasStatementLine } from '../integrations/history/asaasStatementMapper.ts';

const eq = <T>(actual: T, expected: T) => assertEqual(actual, expected, 'valor inesperado');

/** Descrições fictícias no formato observado no extrato real. */
const map = (type: string, value: number, description = 'Linha', paymentId: string | null = null) =>
  mapAsaasStatementLine({ type, value, description, paymentId });

const expectMap = (type: string, value: number, action: string, operationType: string, paymentId: string | null = null) => {
  const m = map(type, value, 'Linha', paymentId);
  eq(`${type}: ${m.action}/${m.operationType}`, `${type}: ${action}/${operationType}`);
};

const cases: TestCase[] = [
  ['recebimento e taxa da cobrança são resolvidos pela cobrança (CA3, CA5)', () => {
    expectMap('PAYMENT_RECEIVED', 100, 'charge_receipt', 'charge_receipt', 'pay_1');
    expectMap('PAYMENT_DUNNING_RECEIVED', 100, 'charge_receipt', 'charge_receipt', 'pay_1');
    expectMap('PAYMENT_FEE', -3, 'charge_fee', 'fee', 'pay_1');
  }],
  ['demais taxas e tarifas viram despesa própria (CA5)', () => {
    for (const type of [
      'PAYMENT_MESSAGING_NOTIFICATION_FEE', 'PAYMENT_SMS_NOTIFICATION_FEE', 'INSTANT_TEXT_MESSAGE_FEE', 'INVOICE_FEE',
      'TRANSFER_FEE', 'BILL_PAYMENT_FEE', 'PIX_TRANSACTION_CREDIT_FEE', 'ASAAS_CARD_TRANSACTION_FEE', 'ASAAS_CARD_TRANSACTION_IOF_FEE',
    ]) expectMap(type, -1, 'fee', 'fee', 'pay_1');
    expectMap('ACCOUNT_INACTIVITY_FEE', -10, 'fee', 'account_fee');
    expectMap('CONTRACTED_CUSTOMER_PLAN_FEE', -10, 'fee', 'account_fee');
  }],
  ['antecipação: crédito, baixa e taxa (CA6)', () => {
    expectMap('RECEIVABLE_ANTICIPATION_GROSS_CREDIT', 100, 'anticipation_credit', 'advance');
    expectMap('RECEIVABLE_ANTICIPATION_DEBIT', -100, 'anticipation_debit', 'advance');
    expectMap('RECEIVABLE_ANTICIPATION_FEE', -4, 'anticipation_fee', 'fee');
  }],
  ['transferência, Pix, boleto e cartão de débito ficam na fila (CA7)', () => {
    eq(map('TRANSFER', -10, 'Transação via Pix com chave para Fulano de Exemplo').operationType, 'pix_sent');
    eq(map('TRANSFER', -10, 'Transferência para conta bancária de Fulano').operationType, 'transfer');
    eq(map('TRANSFER', -10).action, 'queue');
    expectMap('BILL_PAYMENT', -50, 'queue', 'bill_payment');
    expectMap('ASAAS_CARD_TRANSACTION', -20, 'queue', 'purchase');
    eq(map('ASAAS_CARD_TRANSACTION', -20, 'Saque com o cartão Débito').operationType, 'withdrawal');
  }],
  ['estornos ficam na fila como estorno (CA7)', () => {
    for (const [type, value] of [
      ['PAYMENT_REVERSAL', -100], ['CHARGEBACK', -100], ['CHARGEBACK_REVERSAL', 100], ['PAYMENT_FEE_REVERSAL', 3],
      ['ASAAS_CARD_TRANSACTION_REFUND', 20], ['PIX_TRANSACTION_DEBIT_REFUND', 5], ['TRANSFER_REVERSAL', 5],
    ] as const) expectMap(type, value, 'queue', 'refund', 'pay_1');
  }],
  ['tipo desconhecido entra como Outros, na fila (CA8)', () => {
    expectMap('TIPO_QUE_AINDA_NAO_EXISTE', -1, 'queue', 'other');
    expectMap('TIPO_NOVO_FEE', -1, 'queue', 'other');
    expectMap('', -1, 'queue', 'other');
  }],
  ['sinal inesperado ou cobrança sem identificador nunca são resolvidos sozinhos', () => {
    eq(map('PAYMENT_RECEIVED', -100, 'x', 'pay_1').action, 'queue');
    eq(map('PAYMENT_RECEIVED', 100, 'x', null).action, 'queue');
    eq(map('PAYMENT_FEE', 3, 'x', 'pay_1').action, 'queue');
    eq(map('PAYMENT_FEE', -3, 'x', null).action, 'queue');
    eq(map('INVOICE_FEE', 2).action, 'queue');
    eq(map('RECEIVABLE_ANTICIPATION_GROSS_CREDIT', -1).action, 'queue');
    eq(map('RECEIVABLE_ANTICIPATION_DEBIT', 1).action, 'queue');
  }],
  ['o favorecido sai da descrição da transferência (CA7)', () => {
    eq(counterpartyFromDescription('TRANSFER', 'Transação via Pix com chave para Maria da Silva E Filhos'), 'Maria da Silva E Filhos');
    eq(counterpartyFromDescription('TRANSFER', 'Transação via Pix com QR Code para Loja Exemplo'), 'Loja Exemplo');
    eq(counterpartyFromDescription('TRANSFER', 'Transferência agendada'), null);
    eq(counterpartyFromDescription('BILL_PAYMENT', 'Pagamento de conta para teste'), null);
    assert((counterpartyFromDescription('TRANSFER', `Transação via Pix com chave para ${'a'.repeat(300)}`) ?? '').length === 160, 'limite de 160');
  }],
];

export const runStatementMapperTests = (): Promise<TestCaseResult[]> => runCases(cases);
