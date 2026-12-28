import https from 'node:https';
import { ProviderAuthError, ProviderRateLimitError, ProviderRequestError } from '../history/providerClients.ts';

/**
 * API de Conta Corrente do Sicoob (spec 010), com certificado do titular nas duas pontas (mTLS).
 *
 * Regras duras:
 *  - **Somente leitura**: o único `POST` é o do token; as consultas são `GET` de saldo e extrato. Não há outro caminho.
 *  - Endereços fixos; nada digitado pelo titular entra no host ou no caminho.
 *  - Client id, chave, token, número da conta e corpo das respostas **nunca** vão para mensagem de erro ou log.
 */

export const SICOOB_AUTH_URL = 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token';
export const SICOOB_API_URL = 'https://api.sicoob.com.br/conta-corrente/v4';
const SCOPE = 'cco_consulta openid';
/** O banco aceita 2 consultas por segundo */
const MIN_INTERVAL_MS = 600;
const MAX_RETRIES = 3;
const TIMEOUT_MS = 20_000;

export interface SicoobCredentials {
  clientId: string;
  /** Número da conta com o dígito, só números */
  accountNumber: string;
  certPem: string;
  keyPem: string;
}

export interface SicoobBalance {
  balance: number;
}

export type SicoobStatement = { available: true; entries: Array<Record<string, unknown>> } | { available: false };

export interface SicoobClientOptions {
  /** Só nos testes: servidor falso */
  authUrl?: string;
  apiUrl?: string;
  ca?: string;
  sleep?: (ms: number) => Promise<void>;
  nowMs?: () => number;
  /** Endereço público do servidor, citado na mensagem de acesso recusado */
  serverIp?: string;
}

interface Reply {
  status: number;
  retryAfterSeconds: number | null;
  json: Record<string, unknown> | null;
  text: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A resposta pode vir dentro de `resultado` */
const unwrap = (json: Record<string, unknown> | null): Record<string, unknown> => (isObj(json?.resultado) ? json!.resultado : json ?? {}) as Record<string, unknown>;

export class SicoobClient {
  private lastCallAt = 0;
  private token: { value: string; expiresAt: number } | null = null;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly nowMs: () => number;

  constructor(
    private readonly credentials: SicoobCredentials,
    private readonly options: SicoobClientOptions = {}
  ) {
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.nowMs = options.nowMs ?? Date.now;
  }

  private send(url: string, method: 'GET' | 'POST', headers: Record<string, string>, body?: string): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const request = https.request(
        url,
        {
          method,
          headers: { Accept: 'application/json', ...headers, ...(body ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}) },
          cert: this.credentials.certPem,
          key: this.credentials.keyPem,
          ...(this.options.ca ? { ca: this.options.ca } : {}),
          agent: false,
          timeout: TIMEOUT_MS,
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('error', reject);
          response.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let json: unknown = null;
            try {
              json = JSON.parse(text);
            } catch {
              // corpo que não é JSON
            }
            const retry = Number(response.headers['retry-after']);
            resolve({ status: response.statusCode ?? 0, retryAfterSeconds: Number.isFinite(retry) ? retry : null, json: isObj(json) ? json : null, text });
          });
        }
      );
      request.on('timeout', () => request.destroy(new Error('timeout')));
      request.on('error', reject);
      if (body) request.write(body);
      request.end();
    });
  }

  /** Espaça as chamadas e repete em limite, falha de rede e erro do banco. */
  private async call(url: string, method: 'GET' | 'POST', headers: Record<string, string>, body?: string): Promise<Reply> {
    let failure: Error = new ProviderRequestError('Falha ao consultar o Sicoob.', true);
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      const wait = this.lastCallAt + MIN_INTERVAL_MS - this.nowMs();
      if (wait > 0) await this.sleep(wait);
      this.lastCallAt = this.nowMs();
      let reply: Reply;
      try {
        reply = await this.send(url, method, headers, body);
      } catch {
        failure = new ProviderRequestError('Não foi possível falar com o Sicoob (rede, certificado recusado ou tempo esgotado).', true);
        if (attempt < MAX_RETRIES) await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      if (reply.status === 429) {
        failure = new ProviderRateLimitError('O limite de consultas do Sicoob foi atingido. Aguarde alguns minutos e use "Retomar".');
        if (attempt < MAX_RETRIES) await this.sleep(Math.min(30_000, (reply.retryAfterSeconds ?? attempt + 1) * 1000));
        continue;
      }
      if (reply.status >= 500) {
        failure = new ProviderRequestError(`O Sicoob está indisponível no momento (erro ${reply.status}).`, true);
        if (attempt < MAX_RETRIES) await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      return reply;
    }
    throw failure;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.nowMs() < this.token.expiresAt) return this.token.value;
    const reply = await this.call(
      this.options.authUrl ?? SICOOB_AUTH_URL,
      'POST',
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ grant_type: 'client_credentials', client_id: this.credentials.clientId, scope: SCOPE }).toString()
    );
    const value = reply.json?.access_token;
    if (reply.status !== 200 || typeof value !== 'string' || !value) {
      throw new ProviderAuthError('O Sicoob recusou o acesso. Confira o client id e se o certificado é o mesmo cadastrado no aplicativo do banco.');
    }
    const lifetime = Number(reply.json?.expires_in) || 300;
    this.token = { value, expiresAt: this.nowMs() + Math.max(30, lifetime - 30) * 1000 };
    return value;
  }

  private async get(path: string): Promise<Reply> {
    const token = await this.accessToken();
    const reply = await this.call(`${this.options.apiUrl ?? SICOOB_API_URL}${path}`, 'GET', {
      Authorization: `Bearer ${token}`,
      client_id: this.credentials.clientId,
      'Content-Type': 'application/json',
    });
    if (reply.status === 401 || reply.status === 403) {
      const ip = this.options.serverIp ? ` (${this.options.serverIp})` : '';
      throw new ProviderAuthError(
        `O Sicoob recusou a consulta. Confira, no aplicativo do banco, se o endereço do servidor${ip} está cadastrado e se a API Conta Corrente está marcada.`
      );
    }
    return reply;
  }

  private refused(status: number): ProviderRequestError {
    return new ProviderRequestError(`O Sicoob recusou a consulta (erro ${status}). Confira o número da conta desta conexão.`, false);
  }

  async balance(): Promise<SicoobBalance> {
    const reply = await this.get(`/saldo?${new URLSearchParams({ numeroContaCorrente: this.credentials.accountNumber })}`);
    if (reply.status !== 200) throw this.refused(reply.status);
    const balance = Number(unwrap(reply.json).saldo ?? Number.NaN);
    if (!Number.isFinite(balance)) throw new ProviderRequestError('Resposta inesperada do Sicoob ao consultar o saldo.', true);
    return { balance };
  }

  /** Extrato de um mês, do dia `startDay` ao `endDay`. */
  async statement(params: { year: number; month: number; startDay: number; endDay: number }): Promise<SicoobStatement> {
    const day = (n: number) => String(n).padStart(2, '0');
    const query = new URLSearchParams({
      diaInicial: day(params.startDay),
      diaFinal: day(params.endDay),
      agruparCNAB: 'false',
      numeroContaCorrente: this.credentials.accountNumber,
    });
    const reply = await this.get(`/extrato/${params.month}/${params.year}?${query}`);
    if (reply.status === 400 && /dispon[ií]vel/i.test(reply.text)) return { available: false };
    if (reply.status !== 200) throw this.refused(reply.status);
    const entries = unwrap(reply.json).transacoes;
    if (!Array.isArray(entries) || !entries.every(isObj)) throw new ProviderRequestError('Resposta inesperada do Sicoob ao consultar o extrato.', true);
    return { available: true, entries };
  }
}
