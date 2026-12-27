import { DEFAULT_BRAND_NAME } from './defaults.ts';

/** Troca o nome no HTML e no manifesto servidos (spec 005). Sem personalização, devolve o original. */
export interface BrandNames {
  appName: string;
  shortName: string;
}

const isDefault = (b: BrandNames) => b.appName === DEFAULT_BRAND_NAME && b.shortName === DEFAULT_BRAND_NAME;

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function brandIndexHtml(html: string, brand: BrandNames): string {
  if (isDefault(brand)) return html;
  const name = escapeHtml(brand.appName);
  const short = escapeHtml(brand.shortName);
  // Função na substituição: "$" no nome não é interpretado
  return html
    .replace(/(<title>)Vértice/, (_m, head: string) => head + name)
    .replace(/(property="og:title" content=")Vértice/, (_m, head: string) => head + name)
    .replace(/(name="apple-mobile-web-app-title" content=")Vértice/, (_m, head: string) => head + short);
}

export function brandManifest(json: string, brand: BrandNames): string {
  if (isDefault(brand)) return json;
  const manifest = JSON.parse(json) as { name?: string; short_name?: string };
  manifest.name = (manifest.name ?? DEFAULT_BRAND_NAME).replace(DEFAULT_BRAND_NAME, () => brand.appName);
  manifest.short_name = brand.shortName;
  return JSON.stringify(manifest);
}
