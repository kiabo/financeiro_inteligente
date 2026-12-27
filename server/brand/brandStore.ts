import { HttpError } from '../authMiddleware.ts';
import { getSupabaseAdmin, isServerSupabaseConfigured } from '../supabaseAdmin.ts';
import { brandNameForAi } from './aiSafeName.ts';
import { DEFAULT_BRAND_NAME } from './defaults.ts';
import { detectImageType, IMAGE_EXT, validateBrandImage, type ImageKind, type ImageType } from './imageValidation.ts';

/**
 * Marca única da instância (spec 005): uma linha em `app_branding` e as imagens num bucket privado,
 * lidas e gravadas só pelo servidor. Sem linha (ou sem a tabela), vale o padrão do código.
 */

export interface Brand {
  appName: string;
  shortName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  version: number;
}

export interface BrandRow {
  app_name: string;
  short_name: string;
  logo_path: string | null;
  favicon_path: string | null;
  assets_version: number;
  updated_by: string | null;
  updated_at: string;
}

export interface BrandBackend {
  readRow(): Promise<BrandRow | null>;
  writeRow(row: BrandRow): Promise<void>;
  deleteRow(): Promise<void>;
  upload(path: string, content: Buffer, type: ImageType): Promise<void>;
  download(path: string): Promise<Buffer | null>;
  remove(paths: string[]): Promise<void>;
  /** Nomes de empresas e termos do Cofre, para o que vai à IA externa. */
  sensitiveTerms(): Promise<string[]>;
}

const CACHE_MS = 60_000;
const UNAVAILABLE = 'A edição da marca está indisponível no momento.';

const DEFAULT_BRAND: Brand = { appName: DEFAULT_BRAND_NAME, shortName: DEFAULT_BRAND_NAME, logoUrl: null, faviconUrl: null, version: 0 };

const toBrand = (row: BrandRow | null): Brand =>
  row
    ? {
        appName: row.app_name,
        shortName: row.short_name,
        logoUrl: row.logo_path ? `/api/brand/logo?v=${row.assets_version}` : null,
        faviconUrl: row.favicon_path ? `/api/brand/favicon?v=${row.assets_version}` : null,
        version: row.assets_version,
      }
    : { ...DEFAULT_BRAND };

function cleanName(raw: unknown, label: string, min: number, max: number): string {
  if (typeof raw !== 'string' || /[<>\p{Cc}\p{Cf}\u2028\u2029]/u.test(raw)) {
    throw new HttpError(400, `O ${label} tem caracteres não permitidos.`);
  }
  const value = raw.trim().replace(/ {2,}/g, ' ');
  const length = [...value].length;
  if (length < min || length > max) throw new HttpError(400, `O ${label} precisa ter de ${min} a ${max} caracteres.`);
  return value;
}

export function createBrandStore(backend: BrandBackend | null, clock: () => number = Date.now) {
  let cache: { row: BrandRow | null; at: number } | null = null;

  async function cachedRow(): Promise<BrandRow | null> {
    if (cache && clock() - cache.at < CACHE_MS) return cache.row;
    let row: BrandRow | null = null;
    try {
      row = backend ? await backend.readRow() : null;
    } catch (err) {
      console.warn('[Marca] Não foi possível ler a marca; usando o padrão.', err instanceof Error ? err.message : err);
    }
    cache = { row, at: clock() };
    return row;
  }

  /** Para gravar, a leitura precisa funcionar: nunca sobrescrever a marca a partir do padrão por causa de uma falha. */
  async function forWrite(): Promise<{ backend: BrandBackend; row: BrandRow | null }> {
    if (!backend) throw new HttpError(503, UNAVAILABLE);
    try {
      return { backend, row: await backend.readRow() };
    } catch {
      throw new HttpError(503, UNAVAILABLE);
    }
  }

  /** Sempre crescente, mesmo depois de restaurar o padrão: o endereço da imagem nunca se repete no cache. */
  const nextVersion = (row: BrandRow | null) => Math.max((row?.assets_version ?? 0) + 1, Math.floor(clock() / 1000));
  let lastVersion = 0;
  const version = (row: BrandRow | null) => (lastVersion = Math.max(lastVersion + 1, nextVersion(row)));

  const baseRow = (row: BrandRow | null): BrandRow =>
    row ?? {
      app_name: DEFAULT_BRAND_NAME,
      short_name: DEFAULT_BRAND_NAME,
      logo_path: null,
      favicon_path: null,
      assets_version: 0,
      updated_by: null,
      updated_at: '',
    };

  async function persist(store: BrandBackend, row: BrandRow): Promise<Brand> {
    await store.writeRow(row);
    cache = { row, at: clock() };
    return toBrand(row);
  }

  const getBrand = async () => toBrand(await cachedRow());

  return {
    getBrand,

    async getBrandName(): Promise<string> {
      return (await getBrand()).appName;
    },

    /** `null` quando o nome identifica alguém (ou não dá para conferir). */
    async getAiBrandName(): Promise<string | null> {
      const name = (await getBrand()).appName;
      if (name === DEFAULT_BRAND_NAME || !backend) return name;
      try {
        return brandNameForAi(name, await backend.sensitiveTerms());
      } catch {
        return null;
      }
    },

    async saveNames(input: { appName: unknown; shortName: unknown }, userId: string): Promise<Brand> {
      const appName = cleanName(input.appName, 'nome', 2, 40);
      const shortName = cleanName(input.shortName, 'nome curto', 1, 12);
      const { backend: store, row } = await forWrite();
      return persist(store, {
        ...baseRow(row),
        app_name: appName,
        short_name: shortName,
        assets_version: version(row),
        updated_by: userId,
        updated_at: new Date(clock()).toISOString(),
      });
    },

    async saveImage(kind: ImageKind, content: Buffer, userId: string): Promise<Brand> {
      const type = validateBrandImage(kind, content);
      const { backend: store, row } = await forWrite();
      const next = version(row);
      const path = `${kind}-${next}.${IMAGE_EXT[type]}`;
      const column = kind === 'logo' ? 'logo_path' : 'favicon_path';
      const previous = row?.[column] ?? null;
      await store.upload(path, content, type);
      const brand = await persist(store, {
        ...baseRow(row),
        [column]: path,
        assets_version: next,
        updated_by: userId,
        updated_at: new Date(clock()).toISOString(),
      });
      if (previous && previous !== path) await store.remove([previous]).catch(() => undefined);
      return brand;
    },

    async readImage(kind: ImageKind): Promise<{ content: Buffer; type: ImageType; version: number } | null> {
      const row = await cachedRow();
      const path = kind === 'logo' ? row?.logo_path : row?.favicon_path;
      if (!backend || !row || !path) return null;
      const content = await backend.download(path);
      const type = content ? detectImageType(content) : null;
      return content && type ? { content, type, version: row.assets_version } : null;
    },

    async reset(): Promise<void> {
      const { backend: store, row } = await forWrite();
      lastVersion = Math.max(lastVersion, row?.assets_version ?? 0);
      await store.deleteRow();
      cache = { row: null, at: clock() };
      const paths = [row?.logo_path, row?.favicon_path].filter((p): p is string => Boolean(p));
      if (paths.length) await store.remove(paths).catch(() => undefined);
    },
  };
}

export type BrandStore = ReturnType<typeof createBrandStore>;

const BUCKET = 'branding';
const COLUMNS = 'app_name, short_name, logo_path, favicon_path, assets_version, updated_by, updated_at';

function supabaseBrandBackend(): BrandBackend {
  const table = () => getSupabaseAdmin().from('app_branding');
  const bucket = () => getSupabaseAdmin().storage.from(BUCKET);
  const check = (error: { message: string } | null) => {
    if (error) throw new Error(error.message);
  };
  return {
    async readRow() {
      const { data, error } = await table().select(COLUMNS).eq('id', true).maybeSingle();
      check(error);
      return (data as BrandRow | null) ?? null;
    },
    async writeRow(row) {
      check((await table().upsert({ id: true, ...row }, { onConflict: 'id' })).error);
    },
    async deleteRow() {
      check((await table().delete().eq('id', true)).error);
    },
    async upload(path, content, type) {
      check((await bucket().upload(path, content, { contentType: type, upsert: true })).error);
    },
    async download(path) {
      const { data, error } = await bucket().download(path);
      return error || !data ? null : Buffer.from(await data.arrayBuffer());
    },
    async remove(paths) {
      check((await bucket().remove(paths)).error);
    },
    async sensitiveTerms() {
      const admin = getSupabaseAdmin();
      const [companies, vault] = await Promise.all([
        admin.from('companies').select('legal_name, trade_name').limit(1000),
        admin.from('anonymization_vault').select('real_label, sensitive_identifier, secondary_aliases').limit(1000),
      ]);
      check(companies.error);
      check(vault.error);
      const rows = [...(companies.data ?? []), ...(vault.data ?? [])] as Array<Record<string, unknown>>;
      return rows.flatMap((r) => Object.values(r).flat()).filter((v): v is string => typeof v === 'string' && v.length > 0);
    },
  };
}

let shared: BrandStore | null = null;
export function getBrandStore(): BrandStore {
  shared ??= createBrandStore(isServerSupabaseConfigured() ? supabaseBrandBackend() : null);
  return shared;
}

/** Nome para e-mails, WhatsApp e agenda; nunca lança. */
export const getBrandName = () => getBrandStore().getBrandName();
