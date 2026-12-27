import express, { type RequestHandler } from 'express';
import { HttpError, getAuthUser, requireUser } from '../authMiddleware.ts';
import { requireAdminRole, type RoleLoader } from '../integrations/authz.ts';
import { getSupabaseAdmin } from '../supabaseAdmin.ts';
import { getBrandStore, type BrandStore } from './brandStore.ts';
import { IMAGE_MAX_BYTES, type ImageKind } from './imageValidation.ts';

export interface BrandRouterDeps {
  store?: BrandStore;
  authenticate?: RequestHandler;
  loadRole?: RoleLoader;
  /** Só os nomes dos campos alterados, nunca o conteúdo. */
  audit?: (userId: string, fields: string[]) => Promise<void>;
}

const defaultAudit = async (userId: string, fields: string[]) => {
  await getSupabaseAdmin().from('audit_logs').insert({
    tenant_id: userId,
    actor_id: userId,
    action: 'branding.updated',
    entity_type: 'app_branding',
    metadata: { fields },
  });
};

function sendFailure(res: express.Response, err: unknown): void {
  const status = err instanceof HttpError ? err.status : 500;
  if (status === 500) console.error('[Marca]', err instanceof Error ? err.message : err);
  res.status(status).json({ error: err instanceof HttpError ? err.message : 'Não foi possível concluir a operação da marca.' });
}

/** `GET` é público (a tela de login usa); alterar exige sessão e papel `owner`/`admin`. */
export function createBrandRouter(deps: BrandRouterDeps = {}): express.Router {
  const router = express.Router();
  const store = () => deps.store ?? getBrandStore();
  const audit = deps.audit ?? defaultAudit;

  const requireAdmin: RequestHandler = (req, res, next) => {
    void (async () => {
      try {
        const user = getAuthUser(req);
        if (!user.sandbox) await requireAdminRole(user.id, deps.loadRole);
        next();
      } catch (err) {
        sendFailure(res, err);
      }
    })();
  };
  const admin: RequestHandler[] = [deps.authenticate ?? requireUser, requireAdmin];

  const write = (fields: string[], action: (req: express.Request, userId: string) => Promise<unknown>): RequestHandler => (req, res) => {
    void (async () => {
      try {
        const userId = getAuthUser(req).id;
        const result = await action(req, userId);
        await audit(userId, fields).catch(() => undefined);
        res.json(result);
      } catch (err) {
        sendFailure(res, err);
      }
    })();
  };

  router.get('/brand', (_req, res) => {
    void (async () => {
      res.setHeader('Cache-Control', 'no-cache');
      res.json(await store().getBrand());
    })();
  });

  router.put('/brand', ...admin, write(['name', 'short_name'], (req, userId) => {
    const body = (req.body ?? {}) as { appName?: unknown; shortName?: unknown };
    return store().saveNames({ appName: body.appName, shortName: body.shortName }, userId);
  }));

  router.delete('/brand', ...admin, write(['reset'], async () => {
    await store().reset();
    return store().getBrand();
  }));

  for (const kind of ['logo', 'favicon'] as ImageKind[]) {
    router.get(`/brand/${kind}`, (req, res) => {
      void (async () => {
        try {
          const image = await store().readImage(kind);
          if (!image) {
            res.status(404).json({ error: 'Sem imagem personalizada.' });
            return;
          }
          res.setHeader('Content-Type', image.type);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', req.query.v === String(image.version) ? 'public, max-age=31536000, immutable' : 'no-cache');
          res.end(image.content);
        } catch (err) {
          sendFailure(res, err);
        }
      })();
    });

    const rawImage = express.raw({ type: () => true, limit: IMAGE_MAX_BYTES[kind] });
    const readBody: RequestHandler = (req, res, next) => {
      rawImage(req, res, (err?: unknown) => {
        if (!err) return next();
        sendFailure(res, new HttpError(413, `O arquivo passa do limite de ${IMAGE_MAX_BYTES[kind] / 1024} KB.`));
      });
    };
    router.post(`/brand/${kind}`, ...admin, readBody, write([kind], (req, userId) =>
      store().saveImage(kind, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), userId)
    ));
  }

  return router;
}
