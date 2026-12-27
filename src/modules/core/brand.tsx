import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { DEFAULT_BRAND, fetchBrand, readCachedBrand, writeCachedBrand, type Brand } from './brandApi';

interface BrandContextValue {
  brand: Brand;
  /** Aplica na hora o que o servidor acabou de responder. */
  setBrand: (brand: Brand) => void;
}

const BrandContext = createContext<BrandContextValue>({ brand: DEFAULT_BRAND, setBrand: () => undefined });

export const useBrand = () => useContext(BrandContext);

const storage = () => (typeof window === 'undefined' ? null : window.localStorage);

/** Troca o ícone da aba; sem ícone próprio, devolve o do `index.html`. */
function applyFavicon(url: string | null): void {
  document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((link) => {
    link.dataset.defaultHref ??= link.getAttribute('href') ?? '';
    link.dataset.defaultType ??= link.getAttribute('type') ?? '';
    link.href = url ?? link.dataset.defaultHref;
    if (url || !link.dataset.defaultType) link.removeAttribute('type');
    else link.type = link.dataset.defaultType;
  });
}

export function BrandProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [brand, setState] = useState<Brand>(() => readCachedBrand(storage()));
  const setBrand = useCallback((next: Brand) => {
    setState(next);
    writeCachedBrand(storage(), next);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchBrand().then((next) => {
      if (active && next) setBrand(next);
    });
    return () => {
      active = false;
    };
  }, [setBrand]);

  useEffect(() => applyFavicon(brand.faviconUrl), [brand.faviconUrl]);

  return <BrandContext.Provider value={{ brand, setBrand }}>{children}</BrandContext.Provider>;
}
