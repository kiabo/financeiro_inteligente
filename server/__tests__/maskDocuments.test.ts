import { assertEqual, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import { maskDocuments } from '../integrations/history/maskDocuments.ts';

const eq = (input: string, expected: string) => assertEqual(maskDocuments(input), expected, `mascaramento de "${input}"`);

const cases: TestCase[] = [
  ['documentos: CPF e CNPJ, com ou sem pontuação', async () => {
    eq('Pix 123.456.789-09 e 12345678909', 'Pix *** e ***');
    eq('Empresa 12.345.678/0001-90 e 12345678000190', 'Empresa *** e ***');
  }],
  ['documentos: CNPJ com espaço no lugar da barra, como o Sicoob envia (010 CA8)', async () => {
    eq('12.345.678 0001-90', '***');
    eq('Nome Ficticio 12.345.678 0001-90 Ltda', 'Nome Ficticio *** Ltda');
  }],
  ['documentos: raiz de CNPJ no começo do nome de MEI (010 CA8)', async () => {
    eq('12.345.678 Pessoa Ficticia', '*** Pessoa Ficticia');
  }],
  ['documentos: valores, datas, números curtos e CPF já escondido pelo banco ficam como estão', async () => {
    eq('R$ 1.234,56 em 12.11.2026, pedido 1234567890', 'R$ 1.234,56 em 12.11.2026, pedido 1234567890');
    eq('***.456.789-**', '***.456.789-**');
    eq('total 12.345.678,90', 'total 12.345.678,90');
  }],
];

export async function runMaskDocumentsTests(): Promise<TestCaseResult[]> {
  return runCases(cases);
}
