/**
 * Marca do sistema no navegador (spec 005): padrões, leitura pública de `/api/brand`, cache local
 * (só nomes e versão) e as chamadas de administração.
 */
import { apiJson } from './apiClient';

export interface Brand {
  appName: string;
  shortName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  version: number;
}

export const DEFAULT_BRAND: Brand = { appName: 'Vértice', shortName: 'Vértice', logoUrl: null, faviconUrl: null, version: 0 };
export const DEFAULT_LOGO = '/icon.svg';

const CACHE_KEY = 'vertice_brand';

const isName = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 80;
const isImageUrl = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.startsWith('/api/brand/'));

export function parseBrand(raw: unknown): Brand | null {
  if (!raw || typeof raw !== 'object') return null;
  const { appName, shortName, logoUrl, faviconUrl, version } = raw as Record<string, unknown>;
  if (!isName(appName) || !isName(shortName) || !isImageUrl(logoUrl) || !isImageUrl(faviconUrl) || typeof version !== 'number') return null;
  return { appName, shortName, logoUrl, faviconUrl, version };
}

/** `null` quando não dá para confiar na resposta: quem chama mantém o que já tem. */
export async function fetchBrand(fetcher: typeof fetch = fetch): Promise<Brand | null> {
  try {
    const res = await fetcher('/api/brand');
    return res.ok ? parseBrand(await res.json()) : null;
  } catch {
    return null;
  }
}

export function readCachedBrand(storage: Pick<Storage, 'getItem'> | null): Brand {
  try {
    const cached = JSON.parse(storage?.getItem(CACHE_KEY) ?? 'null') as Record<string, unknown> | null;
    return (cached && parseBrand({ ...cached, logoUrl: null, faviconUrl: null })) || DEFAULT_BRAND;
  } catch {
    return DEFAULT_BRAND;
  }
}

export function writeCachedBrand(storage: Pick<Storage, 'setItem'> | null, brand: Brand): void {
  try {
    storage?.setItem(CACHE_KEY, JSON.stringify({ appName: brand.appName, shortName: brand.shortName, version: brand.version }));
  } catch {
    /* sem armazenamento local: o servidor responde a cada abertura */
  }
}

export function documentTitle(appName: string, sectionName: string | null): string {
  return sectionName ? `${sectionName} · ${appName}` : `${appName} — Inteligência Financeira & Viabilidade`;
}

/** Os quatro cantos opacos indicam uma imagem com fundo, que vira uma caixa no menu (CA6). */
export function hasOpaqueBackground(rgba: Uint8ClampedArray, width: number, height: number): boolean {
  if (width < 1 || height < 1 || rgba.length < width * height * 4) return false;
  const alpha = (x: number, y: number) => rgba[(y * width + x) * 4 + 3];
  return [alpha(0, 0), alpha(width - 1, 0), alpha(0, height - 1), alpha(width - 1, height - 1)].every((a) => (a ?? 0) >= 250);
}

export const saveBrandNames = (appName: string, shortName: string) =>
  apiJson<Brand>('/api/brand', { method: 'PUT', body: JSON.stringify({ appName, shortName }) });

export const uploadBrandImage = (kind: 'logo' | 'favicon', file: Blob) =>
  apiJson<Brand>(`/api/brand/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });

export const resetBrand = () => apiJson<Brand>('/api/brand', { method: 'DELETE' });

const brandWrites = {
  names: saveBrandNames,
  image: uploadBrandImage,
};

/** Nomes primeiro, imagens depois: se uma imagem for recusada, a mensagem diz que o nome já valeu. */
export async function saveBrand(
  input: { appName: string; shortName: string; logo: Blob | null; favicon: Blob | null },
  apply: (brand: Brand) => void,
  api: typeof brandWrites = brandWrites
): Promise<void> {
  apply(await api.names(input.appName, input.shortName));
  try {
    if (input.logo) apply(await api.image('logo', input.logo));
    if (input.favicon) apply(await api.image('favicon', input.favicon));
  } catch (err) {
    throw new Error(`O nome foi salvo, mas a imagem não. ${err instanceof Error ? err.message : 'Tente enviá-la de novo.'}`);
  }
}
