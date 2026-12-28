import express, { type Request, type RequestHandler, type Response } from 'express';
import { getAuthUser, requireUser } from '../../authMiddleware.ts';
import { getSupabaseAdmin, isServerSupabaseConfigured } from '../../supabaseAdmin.ts';
import { isCredentialsKeyConfigured } from '../../crypto/secretBox.ts';
import { ProviderError } from '../history/providerClients.ts';
import { HistoryRunError } from '../history/historyRunner.ts';
import { presentConnection, resolvePublicBaseUrl } from '../webhookRoutes.ts';
import type { IntegrationConnectionRow } from '../webhooks/webhookCore.ts';
import { CertificateError, openCertificate } from './certificate.ts';
import { SicoobInputError, parseAccountNumber, parseCertificateUpload, parseClientId } from './sicoobConnection.ts';
import { openSicoobCredentials, sealSicoobCredentials } from './sicoobCredentials.ts';
import { createSicoobClient } from './sicoobDeps.ts';

/**
 * Cadastro e teste da conexão do Sicoob (spec 010). Tudo exige login (JWT aal2) e o titular vem do JWT.
 * Certificado, chave, senha, client id e número da conta **nunca** voltam em resposta nem vão para log.
 */

type ConnectionRow = IntegrationConnectionRow & Record<string, unknown>;

export interface SicoobConnectionStore {
  getAccount(tenantId: string, accountId: string): Promise<{ id: string; company_id: string } | null>;
  insert(row: Record<string, unknown>): Promise<ConnectionRow>;
  /** Só conexões do Sicoob do próprio titular */
  get(tenantId: string, id: string): Promise<ConnectionRow | null>;
  update(tenantId: string, id: string, patch: Record<string, unknown>): Promise<ConnectionRow>;
}

export interface SicoobRouterDeps {
  store?: SicoobConnectionStore;
  authenticate?: RequestHandler;
  audit?: (tenantId: string, action: string, connectionId: string) => Promise<void>;
  createClient?: (connection: ConnectionRow) => { balance(): Promise<unknown> };
  isReady?: () => boolean;
  now?: () => Date;
}

const COLUMNS =
  'id, tenant_id, provider, label, company_id, account_id, webhook_secret_id, config, status, last_event_at, last_error, created_at, updated_at, credentials_encrypted';

const supabaseStore: SicoobConnectionStore = {
  async getAccount(tenantId, accountId) {
    const { data, error } = await getSupabaseAdmin()
      .from('financial_accounts')
      .select('id, company_id')
      .eq('id', accountId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as { id: string; company_id: string } | null) ?? null;
  },
  async insert(row) {
    const { data, error } = await getSupabaseAdmin().from('integration_connections').insert(row).select(COLUMNS).single();
    if (error) throw new Error(error.message);
    return data as unknown as ConnectionRow;
  },
  async get(tenantId, id) {
    const { data, error } = await getSupabaseAdmin()
      .from('integration_connections')
      .select(COLUMNS)
      .eq('id', id)
      .eq('tenant_id', tenantId)
      .eq('provider', 'sicoob')
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as unknown as ConnectionRow | null) ?? null;
  },
  async update(tenantId, id, patch) {
    const { data, error } = await getSupabaseAdmin()
      .from('integration_connections')
      .update(patch)
      .eq('id', id)
      .eq('tenant_id', tenantId)
      .eq('provider', 'sicoob')
      .select(COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return data as unknown as ConnectionRow;
  },
};

async function defaultAudit(tenantId: string, action: string, connectionId: string): Promise<void> {
  await getSupabaseAdmin().from('audit_logs').insert({
    tenant_id: tenantId,
    actor_id: tenantId,
    action,
    entity_type: 'integration_connection',
    entity_id: connectionId,
    metadata: { provider: 'sicoob' },
  });
}

/** Abre o certificado e devolve o que fica guardado: o par cifrado e a validade. */
function readCertificate(body: Record<string, unknown>, now: Date) {
  const upload = parseCertificateUpload(body.certificate_base64, body.certificate_password);
  return openCertificate(upload.pfx, upload.password, now);
}

export function createSicoobRouter(deps: SicoobRouterDeps = {}): express.Router {
  const router = express.Router();
  const store = deps.store ?? supabaseStore;
  const audit = deps.audit ?? defaultAudit;
  const authenticate = deps.authenticate ?? requireUser;
  const createClient = deps.createClient ?? createSicoobClient;
  const now = deps.now ?? (() => new Date());
  const isReady = deps.isReady ?? (() => isServerSupabaseConfigured() && isCredentialsKeyConfigured());

  const handle = (action: (req: Request, tenantId: string, res: Response) => Promise<void>): RequestHandler => (req, res) => {
    if (!isReady()) {
      res.status(503).json({ error: 'Integrações exigem Supabase e CREDENTIALS_ENCRYPTION_KEY configurados no servidor.' });
      return;
    }
    void action(req, getAuthUser(req).id, res).catch((err: unknown) => {
      if (err instanceof SicoobInputError || err instanceof CertificateError) {
        res.status(400).json({ error: err.message });
      } else if (err instanceof HistoryRunError) {
        res.status(err.httpStatus).json({ error: err.message });
      } else if (err instanceof ProviderError) {
        res.status(err.resumable ? 502 : 400).json({ error: err.message });
      } else {
        console.error('[Sicoob] Erro inesperado:', err instanceof Error ? err.message : 'desconhecido');
        res.status(500).json({ error: 'Não foi possível concluir. Tente de novo.' });
      }
    });
  };

  const present = (req: Request, row: ConnectionRow) => presentConnection(row, resolvePublicBaseUrl(req));

  router.post(
    '/integrations/connections/sicoob',
    authenticate,
    handle(async (req, tenantId, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const label = String(body.label ?? '').trim();
      if (label.length < 2 || label.length > 100) throw new SicoobInputError('Informe um nome entre 2 e 100 caracteres.');
      const companyId = String(body.company_id ?? '');
      const accountId = String(body.account_id ?? '');
      if (!companyId || !accountId) throw new SicoobInputError('Selecione a empresa e a conta de destino.');
      const account = await store.getAccount(tenantId, accountId);
      if (!account || account.company_id !== companyId) throw new SicoobInputError('A conta escolhida precisa ser uma conta da empresa.');
      const clientId = parseClientId(body.client_id);
      const accountNumber = parseAccountNumber(body.account_number);
      const certificate = readCertificate(body, now());

      const row = await store.insert({
        tenant_id: tenantId,
        provider: 'sicoob',
        label,
        company_id: companyId,
        account_id: accountId,
        credentials_encrypted: sealSicoobCredentials(
          { clientId, accountNumber, certPem: certificate.certPem, keyPem: certificate.keyPem },
          tenantId
        ),
        config: { cert_valid_until: certificate.validUntil, account_last4: accountNumber.slice(-4) },
        status: 'active',
      });
      await audit(tenantId, 'integration.connected', row.id);
      res.status(201).json({ connection: present(req, row) });
    })
  );

  router.put(
    '/integrations/connections/:id/sicoob',
    authenticate,
    handle(async (req, tenantId, res) => {
      const connection = await store.get(tenantId, String(req.params.id));
      if (!connection) {
        res.status(404).json({ error: 'Conexão não encontrada.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const current = openSicoobCredentials(connection);
      const given = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
      if (!given(body.client_id) && !given(body.account_number) && !given(body.certificate_base64)) {
        throw new SicoobInputError('Nada para atualizar.');
      }
      const certificate = given(body.certificate_base64) ? readCertificate(body, now()) : null;
      const clientId = given(body.client_id) ? parseClientId(body.client_id) : current?.clientId;
      const accountNumber = given(body.account_number) ? parseAccountNumber(body.account_number) : current?.accountNumber;
      const certPem = certificate?.certPem ?? current?.certPem;
      const keyPem = certificate?.keyPem ?? current?.keyPem;
      if (!clientId || !accountNumber || !certPem || !keyPem) {
        throw new SicoobInputError('Informe o client id, o número da conta e o certificado.');
      }

      const config = (connection.config ?? {}) as Record<string, unknown>;
      const row = await store.update(tenantId, connection.id, {
        credentials_encrypted: sealSicoobCredentials({ clientId, accountNumber, certPem, keyPem }, tenantId),
        config: {
          cert_valid_until: certificate?.validUntil ?? config.cert_valid_until,
          account_last4: accountNumber.slice(-4),
        },
        last_error: null,
      });
      await audit(tenantId, 'integration.updated', row.id);
      res.json({ connection: present(req, row) });
    })
  );

  // Testar: consulta o saldo e não grava nada
  router.post(
    '/integrations/connections/:id/sicoob/test',
    authenticate,
    handle(async (req, tenantId, res) => {
      const connection = await store.get(tenantId, String(req.params.id));
      if (!connection) {
        res.status(404).json({ error: 'Conexão não encontrada.' });
        return;
      }
      await createClient(connection).balance();
      res.json({ ok: true });
    })
  );

  return router;
}
