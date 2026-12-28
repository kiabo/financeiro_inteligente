-- ============================================================================
-- 0015 — Extrato do Sicoob por API e "Desfazer importação" (spec 010)
-- Aplicar MANUALMENTE no SQL Editor do Supabase (o mesmo banco serve h-cfo e cfo).
-- Aplicar ANTES de publicar o código que usa o provedor e a função.
-- Idempotente: pode ser executada mais de uma vez.
-- Só AMPLIA o que os CHECKs aceitam e cria uma função: o código que está em produção
-- continua funcionando depois desta migration.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Conexão com banco: provedor `sicoob`, sem endereço de webhook
-- ----------------------------------------------------------------------------
ALTER TABLE public.integration_connections DROP CONSTRAINT IF EXISTS integration_connections_provider_check;
ALTER TABLE public.integration_connections ADD CONSTRAINT integration_connections_provider_check CHECK (
  provider IN ('stripe', 'mercadopago', 'asaas', 'openfinance_generic', 'custom_json_mapping', 'google', 'sicoob')
);

ALTER TABLE public.integration_connections DROP CONSTRAINT IF EXISTS chk_integration_webhook_needs_target;
ALTER TABLE public.integration_connections ADD CONSTRAINT chk_integration_webhook_needs_target CHECK (
  provider = 'google'
  OR (company_id IS NOT NULL AND account_id IS NOT NULL AND (provider = 'sicoob' OR webhook_secret_id IS NOT NULL))
);

ALTER TABLE public.import_runs DROP CONSTRAINT IF EXISTS import_runs_provider_check;
ALTER TABLE public.import_runs ADD CONSTRAINT import_runs_provider_check CHECK (provider IN ('asaas', 'mercadopago', 'sicoob'));

-- ----------------------------------------------------------------------------
-- 2. Desfazer uma importação de extrato (arquivo ou API), numa transação só.
-- SECURITY INVOKER: vale a RLS de quem chama; ninguém alcança dado de outro titular.
-- Lançamentos CRIADOS pela importação só saem se pedido, e ficam os que também estão
-- ligados a linha de outra importação (ou cujo par entre empresa e Pessoal está).
-- Lançamento que já existia e só foi ligado nunca é apagado.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.undo_statement_import(p_import_id UUID, p_delete_created BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_delete  UUID[] := ARRAY[]::UUID[];
  v_created INTEGER := 0;
  v_deleted INTEGER := 0;
BEGIN
  PERFORM 1 FROM public.bank_statement_imports WHERE id = p_import_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Importação não encontrada.' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (SELECT 1 FROM public.import_runs r WHERE r.import_id = p_import_id AND r.status = 'running') THEN
    RAISE EXCEPTION 'Esta importação ainda está em andamento. Espere terminar ou cancele antes de desfazer.'
      USING ERRCODE = 'object_in_use';
  END IF;

  IF p_delete_created THEN
    WITH created AS (
      SELECT DISTINCT t.id, t.cross_movement_id
        FROM public.statement_line_links l
        JOIN public.reconciliation_items i ON i.id = l.item_id
        JOIN public.transactions t ON t.id = l.transaction_id
       WHERE i.import_id = p_import_id AND l.origin = 'created'
    ),
    -- Excluir um lado do movimento entre empresa e Pessoal exclui o outro: o grupo sai ou fica junto
    used_elsewhere AS (
      SELECT c.id
        FROM created c
        JOIN public.transactions g ON g.id = c.id OR g.cross_movement_id = c.cross_movement_id
        JOIN public.statement_line_links l ON l.transaction_id = g.id
        JOIN public.reconciliation_items i ON i.id = l.item_id
       WHERE i.import_id <> p_import_id
    )
    SELECT COALESCE(array_agg(c.id) FILTER (WHERE c.id NOT IN (SELECT id FROM used_elsewhere)), ARRAY[]::UUID[]),
           count(*)
      INTO v_delete, v_created
      FROM created c;

    DELETE FROM public.transactions WHERE id = ANY (v_delete);
    v_deleted := cardinality(v_delete);
  END IF;

  -- Linhas e ligações saem em cascata
  DELETE FROM public.bank_statement_imports WHERE id = p_import_id;

  RETURN jsonb_build_object('deleted', v_deleted, 'kept', CASE WHEN p_delete_created THEN v_created - v_deleted ELSE 0 END);
END;
$$;

REVOKE ALL ON FUNCTION public.undo_statement_import(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_statement_import(UUID, BOOLEAN) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- ROLLBACK (executar manualmente, se necessário — só depois de reverter o código):
--
-- DROP FUNCTION IF EXISTS public.undo_statement_import(UUID, BOOLEAN);
-- DELETE FROM public.integration_connections WHERE provider = 'sicoob';  -- apaga as conexões Sicoob e as execuções delas
-- ALTER TABLE public.import_runs DROP CONSTRAINT import_runs_provider_check;
-- ALTER TABLE public.import_runs ADD CONSTRAINT import_runs_provider_check CHECK (provider IN ('asaas', 'mercadopago'));
-- ALTER TABLE public.integration_connections DROP CONSTRAINT chk_integration_webhook_needs_target;
-- ALTER TABLE public.integration_connections ADD CONSTRAINT chk_integration_webhook_needs_target CHECK (
--   provider = 'google' OR (company_id IS NOT NULL AND account_id IS NOT NULL AND webhook_secret_id IS NOT NULL));
-- ALTER TABLE public.integration_connections DROP CONSTRAINT integration_connections_provider_check;
-- ALTER TABLE public.integration_connections ADD CONSTRAINT integration_connections_provider_check CHECK (
--   provider IN ('stripe', 'mercadopago', 'asaas', 'openfinance_generic', 'custom_json_mapping', 'google'));
-- ----------------------------------------------------------------------------
