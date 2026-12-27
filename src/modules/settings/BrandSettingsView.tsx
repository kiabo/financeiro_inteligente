import { Palette } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { Input, Label } from '../../components/ui/input';
import { useBrand } from '../core/brand';
import { DEFAULT_LOGO, hasOpaqueBackground, resetBrand, saveBrandNames, uploadBrandImage } from '../core/brandApi';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/x-icon,.ico';
const LIMIT_KB = { logo: 512, favicon: 256 };

/** Endereço temporário do arquivo escolhido, para pré-visualizar antes de enviar. */
function usePreviewUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

/** Lê os pixels do logo escolhido e diz se ele tem fundo opaco. */
function useOpaqueWarning(url: string | null): boolean {
  const [opaque, setOpaque] = useState(false);
  useEffect(() => {
    setOpaque(false);
    if (!url) return;
    let active = true;
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context || !active || !canvas.width || !canvas.height) return;
      context.drawImage(image, 0, 0);
      setOpaque(hasOpaqueBackground(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height));
    };
    image.src = url;
    return () => {
      active = false;
    };
  }, [url]);
  return opaque;
}

/** Como a marca aparece no menu e na aba, sempre nos dois temas (cores fixas, sem `dark:`). */
function Preview({ dark, name, logo, favicon }: { dark: boolean; name: string; logo: string; favicon: string }) {
  return (
    <div className={`rounded-[8px] border p-3 ${dark ? 'border-[#1E2F3F] bg-[#0D1A26] text-[#EAF1FF]' : 'border-[#E2E8F0] bg-white text-[#0F172A]'}`}>
      <p className={`mb-2 text-[11px] font-semibold uppercase tracking-[0.04em] ${dark ? 'text-[#9DB0C2]' : 'text-[#72787D]'}`}>
        Tema {dark ? 'escuro' : 'claro'}
      </p>
      <div className="flex items-center gap-2.5">
        <img src={logo} alt="" className={`h-7 w-7 shrink-0 rounded-[4px] border object-contain ${dark ? 'border-[#2A3B4C]' : 'border-[#E2E8F0]'}`} />
        <span className="truncate font-display text-[15px] font-semibold tracking-[-0.015em]">{name}</span>
      </div>
      <div className={`mt-3 flex items-center gap-1.5 rounded-t-[6px] px-2 py-1 text-[11px] ${dark ? 'bg-[#162838]' : 'bg-[#F1F5F9]'}`}>
        <img src={favicon} alt="" className="h-4 w-4 shrink-0 object-contain" />
        <span className="truncate">Visão Geral · {name}</span>
      </div>
    </div>
  );
}

export const BrandSettingsView: React.FC = () => {
  const { brand, setBrand } = useBrand();
  const [appName, setAppName] = useState(brand.appName);
  const [shortName, setShortName] = useState(brand.shortName);
  const [logo, setLogo] = useState<File | null>(null);
  const [favicon, setFavicon] = useState<File | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setAppName(brand.appName);
    setShortName(brand.shortName);
  }, [brand.appName, brand.shortName]);

  const logoPreview = usePreviewUrl(logo);
  const faviconPreview = usePreviewUrl(favicon);
  const opaque = useOpaqueWarning(logoPreview);

  const clearFiles = () => {
    setLogo(null);
    setFavicon(null);
    setRound((n) => n + 1); // recria os campos de arquivo, que não aceitam valor vindo do código
  };

  const run = async (action: () => Promise<void>, success: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ tone: 'success', text: success });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Não foi possível salvar a marca.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    for (const [kind, file] of [['logo', logo], ['favicon', favicon]] as const) {
      if (file && file.size > LIMIT_KB[kind] * 1024) {
        setMessage({ tone: 'error', text: `O ${kind === 'logo' ? 'logo' : 'ícone da aba'} passa do limite de ${LIMIT_KB[kind]} KB.` });
        return;
      }
    }
    void run(async () => {
      let next = await saveBrandNames(appName, shortName);
      setBrand(next);
      if (logo) setBrand((next = await uploadBrandImage('logo', logo)));
      if (favicon) setBrand((next = await uploadBrandImage('favicon', favicon)));
      clearFiles();
    }, 'Marca salva.');
  };

  const handleReset = () => {
    setConfirmReset(false);
    void run(async () => {
      setBrand(await resetBrand());
      clearFiles();
    }, 'Marca padrão restaurada.');
  };

  const previewName = appName.trim() || brand.appName;
  const previewLogo = logoPreview ?? brand.logoUrl ?? DEFAULT_LOGO;
  const previewFavicon = faviconPreview ?? brand.faviconUrl ?? DEFAULT_LOGO;
  const fileClass = 'block w-full text-[12px] text-[#42484C] file:mr-3 file:rounded-[4px] file:border file:border-[#CBD5E1] file:bg-white file:px-3 file:py-1.5 file:text-[12px] file:font-medium dark:text-[#9DB0C2] dark:file:border-[#2A3B4C] dark:file:bg-[#08131D] dark:file:text-[#EAF1FF]';

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#72787D]">Governança</span>
        <div className="flex items-center gap-2">
          <Palette className="h-5 w-5 text-[#0F374A] dark:text-[#A7CBE3]" />
          <h1 className="font-display text-[24px] font-semibold leading-8 tracking-[-0.02em] text-[#0F172A] dark:text-[#EAF1FF]">Marca</h1>
        </div>
        <p className="text-[14px] leading-5 text-[#42484C] dark:text-[#9DB0C2]">
          Nome, logo e ícone da aba usados em todo o sistema, inclusive nos e-mails e alertas.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardContent className="p-4 sm:p-6">
            <form className="space-y-4" onSubmit={handleSave}>
              <div className="space-y-1.5">
                <Label htmlFor="brand-name">Nome do sistema</Label>
                <Input id="brand-name" value={appName} onChange={(e) => setAppName(e.target.value)} minLength={2} maxLength={40} required />
                <p className="text-[12px] text-[#72787D]">
                  Se o nome coincidir com o de uma empresa ou termo do Cofre, ele não é enviado à inteligência artificial.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="brand-short">Nome curto (até 12 letras)</Label>
                <Input id="brand-short" value={shortName} onChange={(e) => setShortName(e.target.value)} maxLength={12} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="brand-logo">Logo (PNG, JPEG, WebP ou ICO, até {LIMIT_KB.logo} KB)</Label>
                <input key={`logo-${round}`} id="brand-logo" type="file" accept={ACCEPT} className={fileClass} onChange={(e) => setLogo(e.target.files?.[0] ?? null)} />
                {opaque && (
                  <p className="text-[12px] text-[#92400E] dark:text-[#FCD34D]">
                    Esta imagem tem fundo opaco e vai aparecer como uma caixa no tema escuro. Um PNG com fundo transparente fica melhor.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="brand-favicon">Ícone da aba (até {LIMIT_KB.favicon} KB)</Label>
                <input key={`favicon-${round}`} id="brand-favicon" type="file" accept={ACCEPT} className={fileClass} onChange={(e) => setFavicon(e.target.files?.[0] ?? null)} />
              </div>
              <p className="text-[12px] text-[#72787D]">
                O ícone do app já instalado no celular ou no computador não muda.
              </p>
              {message && (
                <p role="status" className={message.tone === 'success' ? 'text-[13px] text-[#166534] dark:text-[#86EFAC]' : 'text-[13px] text-[#991B1B] dark:text-[#FCA5A5]'}>
                  {message.text}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>{busy ? 'Salvando…' : 'Salvar marca'}</Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmReset(true)}>Restaurar padrão</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-3 lg:col-span-2">
          <p className="text-[12px] font-medium text-[#334155] dark:text-[#B9CADB]">Pré-visualização</p>
          <Preview dark={false} name={previewName} logo={previewLogo} favicon={previewFavicon} />
          <Preview dark name={previewName} logo={previewLogo} favicon={previewFavicon} />
        </div>
      </div>

      <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restaurar a marca padrão?</DialogTitle>
            <DialogDescription>O nome volta a ser o original e o logo e o ícone enviados são apagados.</DialogDescription>
          </DialogHeader>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmReset(false)}>Cancelar</Button>
            <Button onClick={handleReset}>Restaurar padrão</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
