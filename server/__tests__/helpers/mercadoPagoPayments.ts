/** Pagamentos fictícios no formato visto na consulta do Mercado Pago (spec 011). A conta da chave é a 777. */
export const OWN = '777';

type Obj = Record<string, unknown>;

const base = (id: number, date: string, amount: number): Obj => ({
  id,
  status: 'approved',
  date_created: `${date}T10:00:00.000-03:00`,
  date_approved: `${date}T10:00:00.000-03:00`,
  date_last_updated: `${date}T10:00:00.000-03:00`,
  money_release_date: `${date}T10:00:00.000-03:00`,
  money_release_status: 'released',
  transaction_amount: amount,
  transaction_amount_refunded: 0,
  currency_id: 'BRL',
});

const at = (unit: string, sub: string) => ({ business_info: { unit, sub_unit: sub } });

/** Compra paga com o saldo (cartão de débito do Mercado Pago); `tax` é o IOF por fora. */
export const purchase = (id: number, date: string, amount: number, tax = 0, over: Obj = {}): Obj => ({
  ...base(id, date, amount),
  operation_type: 'regular_payment',
  payment_type_id: 'account_money',
  payment_method_id: 'account_money',
  payer_id: Number(OWN),
  collector: { id: 999, identification: { type: 'CNPJ', number: '11222333000181' } },
  description: 'Assinatura de Exemplo',
  point_of_interaction: at('cards', 'debit_card'),
  transaction_details: { total_paid_amount: Math.round((amount + tax) * 100) / 100, net_received_amount: amount },
  ...(tax ? { fee_details: [{ type: 'iof_fee', fee_payer: 'payer', amount: tax }] } : {}),
  ...over,
});

export const pixSent = (id: number, date: string, amount: number): Obj => ({
  ...base(id, date, amount),
  operation_type: 'money_transfer',
  payment_type_id: 'bank_transfer',
  payment_method_id: 'pix',
  payer_id: Number(OWN),
  collector: { id: 555, first_name: 'Favorecido', last_name: 'Exemplo' },
  point_of_interaction: at('digital_accounts_cards', 'money_outflows'),
  transaction_details: { total_paid_amount: amount },
});

/** Dinheiro que entra vindo de outro banco (por exemplo, da própria empresa). */
export const moneyIn = (id: number, date: string, amount: number): Obj => ({
  ...base(id, date, amount),
  operation_type: 'regular_payment',
  payment_type_id: 'bank_transfer',
  payment_method_id: 'pix',
  collector_id: Number(OWN),
  payer: { id: '123', identification: { type: 'CNPJ', number: '99888777000166' }, email: 'alguem@exemplo.com' },
  point_of_interaction: at('digital_accounts_cards', 'money_inflows'),
  transaction_details: { total_paid_amount: amount, net_received_amount: amount },
});

export const sale = (id: number, date: string, amount: number, fee = 0, over: Obj = {}): Obj => ({
  ...base(id, date, amount),
  operation_type: 'regular_payment',
  payment_type_id: 'bank_transfer',
  payment_method_id: 'pix',
  collector_id: Number(OWN),
  payer: { id: '456', first_name: 'Cliente', last_name: 'Secreto', email: 'cliente@exemplo.com', identification: { number: '12345678901' } },
  description: 'Venda de Exemplo',
  point_of_interaction: at('wallet', 'qr'),
  transaction_details: { total_paid_amount: amount, net_received_amount: Math.round((amount - fee) * 100) / 100 },
  ...over,
});
