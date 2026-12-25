-- ============================================================================
-- 0012 — Extrato do Asaas (spec 009)
-- Aplicar MANUALMENTE no SQL Editor do Supabase (o mesmo banco serve h-cfo e cfo).
-- Aplicar ANTES de publicar o código que usa estas colunas.
-- Idempotente: pode ser executada mais de uma vez.
-- Só ADICIONA colunas anuláveis (ou com padrão) e amplia o que a função e os CHECKs aceitam:
-- o código que está em produção continua funcionando depois desta migration.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Execuções de importação: cobranças (spec 004) ou extrato
-- ----------------------------------------------------------------------------
ALTER TABLE public.import_runs
  ADD COLUMN IF NOT EXISTS kind      TEXT NOT NULL DEFAULT 'payments',
  ADD COLUMN IF NOT EXISTS import_id UUID REFERENCES public.bank_statement_imports(id) ON DELETE SET NULL;

ALTER TABLE public.import_runs DROP CONSTRAINT IF EXISTS chk_import_runs_kind;
ALTER TABLE public.import_runs ADD CONSTRAINT chk_import_runs_kind CHECK (kind IN ('payments', 'statement'));

GRANT SELECT (kind, import_id) ON public.import_runs TO authenticated;

-- O extrato da execução é da mesma conta e do mesmo tenant (mesmo corpo da 0008, mais essa conferência)
CREATE OR REPLACE FUNCTION public.validate_import_run_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.financial_accounts fa
    WHERE fa.id = NEW.account_id AND fa.company_id = NEW.company_id AND fa.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Conta de destino não pertence à empresa/tenant da importação.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.integration_connections ic
    WHERE ic.id = NEW.connection_id AND ic.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Conexão não pertence ao tenant da importação.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NEW.import_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.bank_statement_imports bi
    WHERE bi.id = NEW.import_id AND bi.tenant_id = NEW.tenant_id AND bi.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'Extrato não pertence à conta/tenant da importação.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Extrato vindo de API, com o saldo na véspera da data de início da conta
-- ----------------------------------------------------------------------------
ALTER TABLE public.bank_statement_imports DROP CONSTRAINT IF EXISTS bank_statement_imports_file_format_check;
ALTER TABLE public.bank_statement_imports
  ADD CONSTRAINT bank_statement_imports_file_format_check CHECK (file_format IN ('ofx', 'csv', 'pdf', 'api'));

ALTER TABLE public.bank_statement_imports
  ADD COLUMN IF NOT EXISTS source_opening_balance NUMERIC(14, 2);

-- ----------------------------------------------------------------------------
-- 3. Linha do extrato: favorecido, tipo na fonte e cobrança de origem
-- ----------------------------------------------------------------------------
ALTER TABLE public.reconciliation_items
  ADD COLUMN IF NOT EXISTS counterparty_name TEXT,
  ADD COLUMN IF NOT EXISTS source_type       TEXT,
  ADD COLUMN IF NOT EXISTS payment_ref       TEXT;

ALTER TABLE public.reconciliation_items DROP CONSTRAINT IF EXISTS chk_reconciliation_items_source_fields;
ALTER TABLE public.reconciliation_items ADD CONSTRAINT chk_reconciliation_items_source_fields CHECK (
  (counterparty_name IS NULL OR char_length(counterparty_name) <= 160)
  AND (source_type IS NULL OR char_length(source_type) <= 80)
  AND (payment_ref IS NULL OR char_length(payment_ref) <= 200)
);

-- ----------------------------------------------------------------------------
-- 4. Decisão de linha do extrato grava também a chave do pagamento na fonte
-- (mesmo corpo da 0011, com external_source, external_ref e external_role em `create`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resolve_statement_line(p_item_id UUID, p_actions JSONB)
RETURNS UUID[]
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_item     public.reconciliation_items%ROWTYPE;
  v_row      JSONB;
  v_id       UUID;
  v_touches  BOOLEAN;
  v_first    UUID;
  v_ids      UUID[] := ARRAY[]::UUID[];
  v_created  INTEGER := 0;
  v_resolution TEXT;
BEGIN
  SELECT * INTO v_item FROM public.reconciliation_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Linha do extrato não encontrada.' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_item.resolution <> 'pending' THEN
    RAISE EXCEPTION 'Esta linha do extrato já foi resolvida.' USING ERRCODE = 'unique_violation';
  END IF;

  IF p_actions->>'resolution' = 'ignore' THEN
    v_resolution := 'ignored';
  ELSIF p_actions->>'resolution' = 'apply' THEN
    FOR v_row IN SELECT * FROM jsonb_array_elements(COALESCE(p_actions->'link', '[]'::jsonb)) LOOP
      SELECT t.id, (t.account_id = v_item.account_id OR t.destination_account_id = v_item.account_id)
        INTO v_id, v_touches
        FROM public.transactions t
       WHERE t.id = (v_row->>'transaction_id')::uuid AND t.tenant_id = v_item.tenant_id;
      IF NOT FOUND OR NOT COALESCE(v_touches, FALSE) THEN
        RAISE EXCEPTION 'Lançamento não pertence à conta deste extrato.' USING ERRCODE = 'check_violation';
      END IF;

      IF COALESCE((v_row->>'settle')::boolean, FALSE) THEN
        UPDATE public.transactions SET status = 'paid', payment_date = v_item.line_date WHERE id = v_id;
      END IF;
      IF v_row->>'amount' IS NOT NULL THEN
        UPDATE public.transactions SET amount = (v_row->>'amount')::numeric WHERE id = v_id;
      END IF;

      INSERT INTO public.statement_line_links (tenant_id, item_id, transaction_id, account_id, origin)
      VALUES (v_item.tenant_id, v_item.id, v_id, v_item.account_id, 'linked');
      v_ids := v_ids || v_id;
      v_first := COALESCE(v_first, v_id);
    END LOOP;

    FOR v_row IN SELECT * FROM jsonb_array_elements(COALESCE(p_actions->'create', '[]'::jsonb)) LOOP
      INSERT INTO public.transactions (
        tenant_id, company_id, account_id, destination_account_id, category_id, product_service_id, project_id,
        transaction_type, status, description, counterparty_name, amount, competence_date, due_date, payment_date, notes,
        cross_movement_id, cross_kind, off_statement,
        external_source, external_ref, external_role
      ) VALUES (
        v_item.tenant_id,
        (v_row->>'company_id')::uuid,
        (v_row->>'account_id')::uuid,
        (v_row->>'destination_account_id')::uuid,
        (v_row->>'category_id')::uuid,
        (v_row->>'product_service_id')::uuid,
        (v_row->>'project_id')::uuid,
        (v_row->>'transaction_type')::public.transaction_type,
        (v_row->>'status')::public.transaction_status,
        v_row->>'description',
        v_row->>'counterparty_name',
        (v_row->>'amount')::numeric,
        (v_row->>'competence_date')::date,
        (v_row->>'due_date')::date,
        (v_row->>'payment_date')::date,
        v_row->>'notes',
        (v_row->>'cross_movement_id')::uuid,
        v_row->>'cross_kind',
        COALESCE((v_row->>'off_statement')::boolean, FALSE),
        v_row->>'external_source',
        v_row->>'external_ref',
        v_row->>'external_role'
      ) RETURNING id INTO v_id;

      INSERT INTO public.statement_line_links (tenant_id, item_id, transaction_id, account_id, origin)
      VALUES (v_item.tenant_id, v_item.id, v_id, v_item.account_id, 'created');
      v_ids := v_ids || v_id;
      v_created := v_created + 1;
      IF (v_row->>'account_id')::uuid = v_item.account_id
         OR (v_row->>'destination_account_id')::uuid = v_item.account_id THEN
        v_first := COALESCE(v_first, v_id);
      END IF;
    END LOOP;

    IF v_first IS NULL THEN
      RAISE EXCEPTION 'Nenhum lançamento movimenta a conta deste extrato.' USING ERRCODE = 'check_violation';
    END IF;
    v_resolution := CASE WHEN v_created > 0 THEN 'created' ELSE 'confirmed' END;
  ELSE
    RAISE EXCEPTION 'Ação de extrato desconhecida.' USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.reconciliation_items
     SET resolution = v_resolution,
         resolved_transaction_id = v_first,
         resolved_at = now(),
         operation_type = COALESCE(p_actions->>'operation_type', operation_type)
   WHERE id = v_item.id;

  UPDATE public.bank_statement_imports b
     SET status = CASE WHEN EXISTS (
           SELECT 1 FROM public.reconciliation_items i WHERE i.import_id = b.id AND i.resolution = 'pending'
         ) THEN 'reconciling' ELSE 'completed' END
   WHERE b.id = v_item.import_id;

  RETURN v_ids;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_statement_line(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_statement_line(UUID, JSONB) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- ROLLBACK (executar manualmente, se necessário — só depois de reverter o código):
--
-- Reaplicar resolve_statement_line da 0011 e validate_import_run_tenant da 0008.
-- ALTER TABLE public.reconciliation_items DROP CONSTRAINT IF EXISTS chk_reconciliation_items_source_fields;
-- ALTER TABLE public.reconciliation_items
--   DROP COLUMN IF EXISTS payment_ref, DROP COLUMN IF EXISTS source_type, DROP COLUMN IF EXISTS counterparty_name;
-- ALTER TABLE public.import_runs DROP CONSTRAINT IF EXISTS chk_import_runs_kind;
-- ALTER TABLE public.import_runs DROP COLUMN IF EXISTS import_id, DROP COLUMN IF EXISTS kind;
-- ALTER TABLE public.bank_statement_imports DROP COLUMN IF EXISTS source_opening_balance;
-- (o formato 'api' pode continuar aceito; só dá para retirá-lo sem extratos importados por API.)
-- ----------------------------------------------------------------------------
