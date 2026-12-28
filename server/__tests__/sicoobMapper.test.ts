import { assert, assertEqual, assertRejects, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { mapSicoobEntry } from '../integrations/sicoob/sicoobMapper.ts';

const eq = <T>(actual: T, expected: T) => assertEqual(actual, expected, 'valor inesperado');
const TODAY = '2026-12-27';

/** Mesmo formato da resposta real, com dados inventados. */
const entry = (over: Record<string, unknown> = {}) => ({
  transactionId: '11111111-2222-3333-4444-555555555555', tipo: 'DEBITO', valor: '150.75', data: '2026-12-10T14:30',
  dataLote: '2026-12-10', descricao: 'PIX EMITIDO OUTRA IF', numeroDocumento: 'Pix',
  descInfComplementar: 'Pix enviado|@Fornecedor Ficticio Ltda|@12.345.678 0001-90|@Cobranca mensal', ...over,
});
const map = (over: Record<string, unknown> = {}) => mapSicoobEntry(entry(over), TODAY)!;

const cases: TestCase[] = [
  ['Sicoob: débito sai, crédito entra, com a data da movimentação (010 CA2)', () => {
    eq(map().amount, -150.75);
    eq(map({ tipo: 'CREDITO' }).amount, 150.75);
    eq(map({ valor: '-150.75' }).amount, -150.75);
    eq(map({ tipo: 'OUTRO', valor: '-10.00' }).amount, -10);
    eq(map().date, '2026-12-10');
    eq(map().id, '11111111-2222-3333-4444-555555555555');
    eq(map().sourceType, 'PIX EMITIDO OUTRA IF');
  }],
  ['Sicoob: a linha diz quem recebeu e a mensagem, sem o documento (010 CA3, CA8)', () => {
    const line = map();
    eq(line.counterparty, 'Fornecedor Ficticio Ltda');
    eq(line.description, 'PIX EMITIDO OUTRA IF · Fornecedor Ficticio Ltda · Cobranca mensal');
    eq(map({ descInfComplementar: 'Pix enviado|@Pessoa Ficticia|@***.456.789-**|@' }).description, 'PIX EMITIDO OUTRA IF · Pessoa Ficticia');
  }],
  ['Sicoob: documento dentro do nome ou da mensagem é escondido (010 CA8)', () => {
    const line = map({ descInfComplementar: 'Pix enviado|@12.345.678 Pessoa Ficticia|@12.345.678 0001-90|@ref 123.456.789-09' });
    assert(!/\d{3}\.\d{3}/.test(`${line.description} ${line.counterparty}`), line.description);
    eq(line.counterparty, '*** Pessoa Ficticia');
  }],
  ['Sicoob: texto complementar em outro formato é mantido, sem inventar favorecido', () => {
    const line = map({ descricao: 'CRÉDITO TED BANCO -STR', tipo: 'CREDITO', descInfComplementar: 'Remetente Ficticio 12345678000190' });
    eq(line.counterparty, null);
    eq(line.description, 'CRÉDITO TED BANCO -STR · Remetente Ficticio ***');
    eq(map({ descInfComplementar: '' }).description, 'PIX EMITIDO OUTRA IF');
  }],
  ['Sicoob: tipo de operação pela descrição do banco; desconhecido vai para "Outros" (010 CA2)', () => {
    eq(map().operationType, 'pix_sent');
    eq(map({ descricao: 'CRÉDITO DEVOLUÇÃO PIX', tipo: 'CREDITO' }).operationType, 'refund');
    eq(map({ descricao: 'CRÉDITO TED BANCO', tipo: 'CREDITO' }).operationType, 'transfer');
    // A mensagem de quem pagou não muda o tipo
    eq(map({ descricao: 'LANCAMENTO NOVO', descInfComplementar: 'Pix enviado|@X Ficticio|@|@taxa de compra' }).operationType, 'other');
  }],
  ['Sicoob: lançamento futuro fica de fora', () => {
    eq(mapSicoobEntry(entry({ data: '2026-12-28T00:00' }), TODAY), null);
  }],
  ['Sicoob: movimentação sem número, data ou valor interrompe em vez de sumir', async () => {
    for (const bad of [{ transactionId: '' }, { data: 'ontem', dataLote: '' }, { valor: 'x' }]) {
      await assertRejects(() => mapSicoobEntry(entry(bad), TODAY), /Resposta inesperada/, 'movimentação inválida');
    }
  }],
  ['Sicoob: textos longos são cortados nos limites do banco de dados', () => {
    const line = map({ descInfComplementar: `Pix enviado|@${'N'.repeat(300)}|@|@${'M'.repeat(300)}` });
    assert(line.description.length <= 240 && line.counterparty!.length <= 160, 'limites');
  }],
];

export async function runSicoobMapperTests(): Promise<TestCaseResult[]> {
  return runCases(cases);
}
