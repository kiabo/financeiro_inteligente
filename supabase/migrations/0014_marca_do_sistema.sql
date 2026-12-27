-- ============================================================================
-- 0014 — Marca do sistema (spec 005): nome, nome curto, logo e favicon
-- Aplicar MANUALMENTE no SQL Editor do Supabase (o mesmo banco serve h-cfo e cfo).
-- Aplicar ANTES de publicar o código que usa esta tabela.
-- Idempotente: pode ser executada mais de uma vez.
-- Só ADICIONA: o código que está em produção continua funcionando depois dela.
-- ============================================================================

-- 1. Auditoria de troca da marca (o valor novo não é usado neste script)
ALTER TYPE public.audit_action ADD VALUE IF NOT EXISTS 'branding.updated';

-- 2. Uma marca para a instância inteira: exceção aprovada à constituição nº 2 (sem tenant_id).
--    A proteção é não haver NENHUMA política nem privilégio para anon e authenticated: só o servidor lê e grava.
CREATE TABLE IF NOT EXISTS public.app_branding (
  id             BOOLEAN     PRIMARY KEY DEFAULT TRUE CHECK (id),
  app_name       TEXT        NOT NULL CHECK (char_length(app_name) BETWEEN 2 AND 40),
  short_name     TEXT        NOT NULL CHECK (char_length(short_name) BETWEEN 1 AND 12),
  logo_path      TEXT,
  favicon_path   TEXT,
  assets_version INTEGER     NOT NULL DEFAULT 1,
  updated_by     UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.app_branding ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_branding FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_branding FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_branding TO service_role;

-- 3. Bucket privado das imagens, sem nenhuma política em storage.objects (só a service role acessa)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'branding',
  'branding',
  FALSE,
  524288,
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon']
)
ON CONFLICT (id) DO UPDATE
  SET public = FALSE,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ----------------------------------------------------------------------------
-- Rollback (só depois de reverter o código):
--   DROP TABLE IF EXISTS public.app_branding;
--   O bucket "branding" é removido pelo painel (Storage → esvaziar e excluir).
--   O valor 'branding.updated' do enum não é removível e é inofensivo.
-- ----------------------------------------------------------------------------
