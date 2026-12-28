/** Regras puras da conexão do Sicoob (spec 010): o que se aceita no cadastro e o que se pode editar. */

export class SicoobInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SicoobInputError';
  }
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function parseClientId(value: unknown): string {
  const clientId = text(value);
  if (!/^[A-Za-z0-9._-]{8,128}$/.test(clientId)) {
    throw new SicoobInputError('Confira o client id: copie o código exatamente como aparece no aplicativo do Sicoob.');
  }
  return clientId;
}

/** Número da conta corrente com o dígito; pontos, traços e espaços são aceitos e retirados. */
export function parseAccountNumber(value: unknown): string {
  const number = text(value).replace(/[\s.-]/g, '');
  if (!/^\d{3,20}$/.test(number)) throw new SicoobInputError('Informe o número da conta corrente com o dígito, só números.');
  return number;
}

export function parseCertificateUpload(base64: unknown, password: unknown): { pfx: Buffer; password: string } {
  const content = text(base64);
  if (!content) throw new SicoobInputError('Escolha o arquivo do certificado (.pfx ou .p12).');
  // A senha vai como foi digitada (pode começar ou terminar com espaço)
  if (typeof password !== 'string' || !password || password.length > 200) throw new SicoobInputError('Informe a senha do certificado.');
  return { pfx: Buffer.from(content, 'base64'), password };
}

/** A edição comum da conexão só troca nome e situação; o resto passa por "Trocar certificado". */
export function assertSicoobPatch(body: Record<string, unknown>): void {
  const forbidden = ['account_id', 'config', 'signing_secret', 'api_access_token', 'rotate_url'].filter((key) => body[key] !== undefined);
  if (forbidden.length > 0) {
    throw new SicoobInputError('No Sicoob só dá para mudar o nome e pausar. Para mudar os dados do banco, use "Trocar certificado".');
  }
}
