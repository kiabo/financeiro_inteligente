import type { OperationType } from '../../../src/modules/integrations/operationTypes.ts';

/**
 * Extrato do Asaas (spec 009): tipo da movimentação → tipo de operação (spec 008) e o que fazer com a linha.
 * Listas explícitas, nunca por sufixo: o Asaas cria tipos novos, e o desconhecido vai para a fila.
 */

export type StatementAction =
  /** Ligar à receita da cobrança (criando a cobrança se faltar) */
  | 'charge_receipt'
  /** Taxa da cobrança: o valor é o da linha */
  | 'charge_fee'
  /** Despesa própria de taxa ou tarifa */
  | 'fee'
  | 'anticipation_credit'
  | 'anticipation_debit'
  | 'anticipation_fee'
  /** Decisão do titular */
  | 'queue';

export interface MappedStatementLine {
  operationType: OperationType;
  action: StatementAction;
  counterparty: string | null;
}

const RECEIPTS = new Set(['PAYMENT_RECEIVED', 'PAYMENT_DUNNING_RECEIVED']);

const FEES = new Set([
  'TRANSFER_FEE', 'PIX_TRANSACTION_DEBIT_FEE', 'PIX_TRANSACTION_CREDIT_FEE',
  'PAYMENT_MESSAGING_NOTIFICATION_FEE', 'PAYMENT_SMS_NOTIFICATION_FEE', 'INSTANT_TEXT_MESSAGE_FEE', 'PHONE_CALL_NOTIFICATION_FEE',
  'BILL_PAYMENT_FEE', 'INVOICE_FEE', 'PRODUCT_INVOICE_FEE', 'CONSUMER_INVOICE_FEE', 'POSTAL_SERVICE_FEE',
  'PAYMENT_DUNNING_REQUEST_FEE', 'PAYMENT_DUNNING_RECEIVED_FEE', 'PAYMENT_DUNNING_RECEIVED_IN_CASH_FEE', 'PAYMENT_DUNNING_CANCELLATION_FEE',
  'ASAAS_CARD_TRANSACTION_FEE', 'ASAAS_CARD_TRANSACTION_WITHDRAWAL_FEE', 'ASAAS_CARD_TRANSACTION_IOF_FEE',
  'ASAAS_DEBIT_CARD_REQUEST_FEE', 'ASAAS_PREPAID_CARD_REQUEST_FEE', 'REFUND_REQUEST_FEE', 'PAYMENT_SPLIT_FEE',
  'PAYMENT_ORIGIN_CHANNEL_FEE', 'CREDIT_BUREAU_REPORT',
]);

const ACCOUNT_FEES = new Set(['ACCOUNT_INACTIVITY_FEE', 'CONTRACTED_CUSTOMER_PLAN_FEE']);

const REFUNDS = new Set([
  'PAYMENT_REVERSAL', 'PAYMENT_REFUND_CANCELLED', 'CHARGEBACK', 'CHARGEBACK_REVERSAL', 'REVERSAL', 'DEBIT_REVERSAL',
  'PAYMENT_FEE_REVERSAL', 'TRANSFER_REVERSAL', 'INTERNAL_TRANSFER_REVERSAL', 'BILL_PAYMENT_REFUNDED', 'BILL_PAYMENT_CANCELLED',
  'BILL_PAYMENT_FEE_CANCELLED', 'PIX_TRANSACTION_DEBIT_REFUND', 'PIX_TRANSACTION_CREDIT_REFUND', 'PIX_TRANSACTION_CREDIT_REFUND_CANCELLATION',
  'ASAAS_CARD_TRANSACTION_REFUND', 'ASAAS_CARD_TRANSACTION_PARTIAL_REFUND', 'ASAAS_CARD_BILL_PAYMENT_REFUND', 'CHARGED_FEE_REFUND',
]);

/** O nome de quem recebeu vem na própria descrição ("Transação via Pix com chave para …"). */
export function counterpartyFromDescription(type: string, description: string): string | null {
  if (type !== 'TRANSFER') return null;
  const name = / para (.+)$/.exec(description.replace(/\s+/g, ' ').trim())?.[1]?.trim();
  return name ? name.slice(0, 160) : null;
}

export function mapAsaasStatementLine(line: {
  type: string;
  value: number;
  description: string;
  paymentId: string | null;
}): MappedStatementLine {
  const { type, value, paymentId } = line;
  const counterparty = counterpartyFromDescription(type, line.description);
  const to = (operationType: OperationType, action: StatementAction = 'queue'): MappedStatementLine => ({ operationType, action, counterparty });
  // Sinal fora do esperado: nada é resolvido sozinho
  const when = (ok: boolean, action: StatementAction): StatementAction => (ok ? action : 'queue');

  if (RECEIPTS.has(type)) return to('charge_receipt', when(value > 0 && !!paymentId, 'charge_receipt'));
  if (type === 'PAYMENT_FEE') return to('fee', when(value < 0 && !!paymentId, 'charge_fee'));
  if (FEES.has(type)) return to('fee', when(value < 0, 'fee'));
  if (ACCOUNT_FEES.has(type)) return to('account_fee', when(value < 0, 'fee'));
  if (type === 'RECEIVABLE_ANTICIPATION_GROSS_CREDIT') return to('advance', when(value > 0, 'anticipation_credit'));
  if (type === 'RECEIVABLE_ANTICIPATION_DEBIT') return to('advance', when(value < 0, 'anticipation_debit'));
  if (type === 'RECEIVABLE_ANTICIPATION_FEE') return to('fee', when(value < 0, 'anticipation_fee'));
  if (type === 'TRANSFER') return to(/pix/i.test(line.description) ? 'pix_sent' : 'transfer');
  if (type === 'BILL_PAYMENT') return to('bill_payment');
  if (type === 'ASAAS_CARD_TRANSACTION') return to(/saque/i.test(line.description) ? 'withdrawal' : 'purchase');
  if (REFUNDS.has(type)) return to('refund');
  return to('other');
}
