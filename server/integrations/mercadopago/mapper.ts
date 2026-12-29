import type { OperationType } from '../../../src/modules/integrations/operationTypes.ts';
import { maskDocuments } from '../history/maskDocuments.ts';
import { mercadoPagoPayerName } from '../webhooks/adapters/mercadopago.ts';
import { roundMoney, toISODateBR, toNumberOrNull } from '../webhooks/utils.ts';

/**
 * Extrato do Mercado Pago (spec 011): um pagamento da consulta → as linhas que ele faz no saldo.
 * Só saem daqui data, valor, texto mascarado, nome e o id do pagamento.
 */

export type MercadoPagoAction =
  /** Venda: ligar à receita (criando se faltar) e à taxa */
  | 'sale'
  /** Dinheiro que entra de outro banco: liga se já houver receita, senão o titular decide */
  | 'transfer_in'
  /** Estorno: liga se já estiver lançado */
  | 'refund'
  | 'queue';

export interface MercadoPagoMovement {
  key: string;
  date: string;
  /** Positivo = entrada */
  amount: number;
  description: string;
  operationType: OperationType;
  action: MercadoPagoAction;
  counterparty: string | null;
  /** Id do pagamento, nas vendas e estornos */
  paymentRef: string | null;
  sourceType: string;
  sale?: { gross: number; fee: number };
}

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const money = (v: unknown): number => roundMoney(toNumberOrNull(v) ?? 0);

const MOVED = new Set(['approved', 'in_mediation', 'refunded', 'charged_back']);
/** Meios que não passam pelo saldo da conta quando é ela que paga */
const OFF_BALANCE = new Set(['credit_card', 'debit_card', 'prepaid_card', 'ticket', 'atm']);
const SALE_OPERATIONS = new Set(['regular_payment', 'recurring_payment', 'pos_payment', 'payment_addition']);
const EMAILS = /[^\s@]+@[^\s@]+\.[a-z]{2,}/gi;

const clean = (value: unknown): string => maskDocuments(text(value).replace(EMAILS, '***')).replace(/\s+/g, ' ').trim().slice(0, 240);

/** `null` quando não dá para saber se o dinheiro entrou ou saiu desta conta. */
export function mapMercadoPagoMovements(payment: Obj, ownAccountId: string, todayISO: string): MercadoPagoMovement[] | null {
  const id = payment.id === undefined || payment.id === null ? '' : String(payment.id);
  if (!id) return null;
  const status = text(payment.status);
  if (!MOVED.has(status)) return [];

  const receiver = String(payment.collector_id ?? asObj(payment.collector).id ?? '');
  const payer = String(payment.payer_id ?? asObj(payment.payer).id ?? '');
  const incoming = receiver === ownAccountId;
  if (!incoming && payer !== ownAccountId) return null;

  const operation = text(payment.operation_type);
  const paymentType = text(payment.payment_type_id);
  const details = asObj(payment.transaction_details);
  const created = toISODateBR(payment.date_created, new Date(`${todayISO}T12:00:00Z`));
  const sourceType = `${operation}/${paymentType}`.slice(0, 80);
  const description = clean(payment.description);

  let original: MercadoPagoMovement;
  if (incoming) {
    const released = payment.money_release_date ?? payment.date_approved ?? payment.date_created;
    const date = toISODateBR(released, new Date(`${todayISO}T12:00:00Z`));
    // Ainda não liberado: é "a receber", não está no saldo
    if (text(payment.money_release_status) === 'pending' || date > todayISO) return [];
    const gross = money(payment.transaction_amount);
    const fees = (Array.isArray(payment.fee_details) ? (payment.fee_details as Obj[]) : [])
      .filter((f) => f.fee_payer !== 'payer')
      .reduce((s, f) => s + money(f.amount), 0);
    const net = toNumberOrNull(details.net_received_amount) === null ? roundMoney(gross - fees) : money(details.net_received_amount);
    const fromBank = asObj(asObj(payment.point_of_interaction).business_info).sub_unit === 'money_inflows';
    const transfer = fromBank || payer === ownAccountId || operation === 'money_transfer' || operation === 'account_fund';
    const base = { key: `mercadopago:${id}`, date, amount: net, counterparty: mercadoPagoPayerName(payment), sourceType };
    if (transfer) {
      const fallback = payment.payment_method_id === 'pix' ? 'Pix recebido' : 'Dinheiro recebido';
      original = { ...base, description: description || fallback, operationType: 'transfer', action: 'transfer_in', paymentRef: id };
    } else if (SALE_OPERATIONS.has(operation) && net <= gross) {
      original = {
        ...base,
        description: description || 'Venda pelo Mercado Pago',
        operationType: 'charge_receipt',
        action: 'sale',
        paymentRef: id,
        sale: { gross, fee: roundMoney(gross - net) },
      };
    } else {
      original = { ...base, description: description || 'Entrada no Mercado Pago', operationType: 'other', action: 'queue', paymentRef: null };
    }
  } else {
    if (OFF_BALANCE.has(paymentType)) return [];
    const extras = (Array.isArray(payment.fee_details) ? (payment.fee_details as Obj[]) : [])
      .filter((f) => f.fee_payer === 'payer')
      .reduce((s, f) => s + money(f.amount), 0);
    const total = toNumberOrNull(details.total_paid_amount) === null ? roundMoney(money(payment.transaction_amount) + extras) : money(details.total_paid_amount);
    let operationType: OperationType = 'other';
    let fallback = 'Pagamento pelo Mercado Pago';
    if (operation === 'money_transfer') {
      const pix = payment.payment_method_id === 'pix';
      operationType = pix ? 'pix_sent' : 'transfer';
      fallback = pix ? 'Pix enviado' : 'Transferência enviada';
    } else if (operation === 'investment') {
      operationType = 'investment';
      fallback = 'Aplicação';
    } else if (paymentType === 'account_money') {
      operationType = 'purchase';
      fallback = 'Compra pelo Mercado Pago';
    }
    original = {
      key: `mercadopago:${id}`,
      date: created,
      amount: -total,
      description: description || fallback,
      operationType,
      action: 'queue',
      counterparty: mercadoPagoPayerName({ payer: payment.collector }),
      paymentRef: null,
      sourceType,
    };
  }

  return [original, ...refundsOf(payment, original, id, todayISO)];
}

/** Cada estorno é uma linha própria, com o sinal contrário ao do pagamento. */
function refundsOf(payment: Obj, original: MercadoPagoMovement, id: string, todayISO: string): MercadoPagoMovement[] {
  const status = text(payment.status);
  const refunded = money(payment.transaction_amount_refunded);
  const fully = status === 'refunded' || status === 'charged_back';
  if (!fully && refunded <= 0) return [];
  const listed = (Array.isArray(payment.refunds) ? (payment.refunds as Obj[]) : [])
    .filter((r) => r.status === undefined || r.status === 'approved')
    .map((r) => ({ key: `mercadopago:${id}:refund:${String(r.id)}`, amount: money(r.amount), when: r.date_created }));
  const entries = listed.length > 0 ? listed : [{ key: `mercadopago:${id}:refund`, amount: refunded || money(payment.transaction_amount), when: payment.date_last_updated }];
  const sign = original.amount > 0 ? -1 : 1;
  return entries
    .filter((e) => e.amount > 0)
    .map((e) => ({
      key: e.key,
      date: toISODateBR(e.when, new Date(`${todayISO}T12:00:00Z`)),
      amount: sign * e.amount,
      description: `Estorno: ${original.description}`.slice(0, 240),
      operationType: 'refund',
      action: 'refund',
      counterparty: original.counterparty,
      paymentRef: id,
      sourceType: original.sourceType,
    }));
}
