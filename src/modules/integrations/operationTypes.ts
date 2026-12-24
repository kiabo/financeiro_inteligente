/** Spec 008 (CA1): classificação única das operações de extrato, usada por todas as fontes. */

export const OPERATION_TYPES = {
  charge_receipt: 'Recebimento de cobrança',
  fee: 'Taxa',
  refund: 'Estorno ou chargeback',
  transfer: 'Transferência',
  bill_payment: 'Pagamento de conta ou boleto',
  pix_sent: 'Pix enviado',
  withdrawal: 'Saque',
  purchase: 'Compra',
  account_fee: 'Tarifa da conta',
  advance: 'Antecipação',
  loan: 'Empréstimo',
  investment: 'Aplicação ou resgate',
  yield: 'Rendimento',
  other: 'Outros',
} as const;

export type OperationType = keyof typeof OPERATION_TYPES;

type Sign = 'in' | 'out';

/** A primeira regra que casar vence; a ordem importa (ex.: "tarifa" antes de "taxa"). */
const SUGGESTIONS: Array<[OperationType, RegExp, Sign?]> = [
  ['refund', /estorno|chargeback|devolu/],
  ['yield', /rendimento|juros sobre|\bcdi\b/, 'in'],
  ['account_fee', /tarifa|mensalidade|anuidade|cesta de servico/, 'out'],
  ['fee', /\btaxa\b/, 'out'],
  ['advance', /antecipa/],
  ['investment', /aplica|resgate|\bcdb\b|poupanca/],
  ['loan', /emprestimo|financiamento/],
  ['withdrawal', /saque/, 'out'],
  ['charge_receipt', /cobranca|fatura recebida|liquidacao de boleto/, 'in'],
  ['bill_payment', /boleto|pagamento de conta|\bdarf\b|\bdas\b|convenio/, 'out'],
  ['transfer', /transferencia|\bted\b|\bdoc\b|\btransf\b/],
  ['pix_sent', /pix/, 'out'],
  ['purchase', /compra|cartao de debito/, 'out'],
];

export function suggestOperationType(description: string, amount: number): OperationType {
  const text = description.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const sign: Sign = amount > 0 ? 'in' : 'out';
  return SUGGESTIONS.find(([, re, only]) => (!only || only === sign) && re.test(text))?.[0] ?? 'other';
}
