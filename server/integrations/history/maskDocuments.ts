/**
 * CPF e CNPJ de terceiros não são guardados (spec 009, CA12; spec 010, CA8): vêm, por exemplo, no nome de um MEI.
 * Reconhece CNPJ (também com espaço no lugar da barra, como o Sicoob envia), CPF e a raiz de CNPJ pontuada.
 */
const DOCUMENTS =
  /(?<!\d)(?:\d{2}\.?\d{3}\.?\d{3}[/ ]?\d{4}-?\d{2}(?!\d)|\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)|\d{2}\.\d{3}\.\d{3}(?![\d,/-]))/g;

export const maskDocuments = (text: string): string => text.replace(DOCUMENTS, '***');
