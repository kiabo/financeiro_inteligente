-- ============================================================================
-- 0017 — Estorno na categoria da despesa original (spec 014)
-- Aplicar pelo SQL Editor do Supabase (o mesmo banco serve h-cfo e cfo), ANTES de publicar o código.
-- Idempotente: pode ser executada mais de uma vez.
-- Só acrescenta colunas, restrições e um gatilho: o código em produção continua funcionando.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Marca de estorno e vínculo com a despesa devolvida
-- ----------------------------------------------------------------------------
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS is_reversal    BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reversal_of_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL;

-- Estorno é uma entrada comum (o saldo não muda de regra); fora dos movimentos entre empresa e Pessoal
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS chk_transactions_reversal;
ALTER TABLE public.transactions ADD CONSTRAINT chk_transactions_reversal CHECK (
  (NOT is_reversal OR (transaction_type = 'income' AND cross_movement_id IS NULL))
  AND (reversal_of_id IS NULL OR (is_reversal AND reversal_of_id <> id))
);

CREATE INDEX IF NOT EXISTS idx_transactions_reversal_of
  ON public.transactions (tenant_id, reversal_of_id) WHERE reversal_of_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. A despesa é do mesmo titular e empresa, e não é estornada além do valor dela
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_transaction_reversal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_original public.transactions%ROWTYPE;
  v_others   NUMERIC(14, 2);
  v_group    TEXT;
BEGIN
  IF NOT NEW.is_reversal THEN
    RETURN NEW;
  END IF;

  -- Categoria excluída fica nula (ON DELETE SET NULL): quem exige categoria é a tela
  IF NEW.category_id IS NOT NULL THEN
    SELECT c.group_type::text INTO v_group FROM public.categories c WHERE c.id = NEW.category_id;
    IF FOUND AND v_group NOT IN
       ('tax_deduction', 'direct_cost', 'fixed_expense', 'variable_expense', 'capex', 'financial_expense') THEN
      RAISE EXCEPTION 'Estorno usa uma categoria de despesa.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.reversal_of_id IS NULL OR NEW.status = 'canceled' THEN
    RETURN NEW;
  END IF;

  -- Marcar como pago ou trocar o texto não refaz a conta do vínculo que já existe
  IF TG_OP = 'UPDATE' THEN
    IF OLD.is_reversal
       AND OLD.status <> 'canceled'
       AND OLD.reversal_of_id IS NOT DISTINCT FROM NEW.reversal_of_id
       AND OLD.amount = NEW.amount
       AND OLD.company_id = NEW.company_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Trava a despesa: dois estornos ao mesmo tempo não passam do valor juntos.
  -- A chave estrangeira ignora RLS, por isso o titular é conferido aqui.
  SELECT * INTO v_original FROM public.transactions
   WHERE id = NEW.reversal_of_id AND tenant_id = NEW.tenant_id AND company_id = NEW.company_id
     FOR UPDATE;
  IF NOT FOUND OR v_original.transaction_type <> 'expense' OR v_original.status = 'canceled' THEN
    RAISE EXCEPTION 'A despesa original precisa ser uma saída desta empresa, não cancelada.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(SUM(t.amount), 0) INTO v_others FROM public.transactions t
   WHERE t.tenant_id = NEW.tenant_id AND t.reversal_of_id = NEW.reversal_of_id
     AND t.id <> NEW.id AND t.status <> 'canceled';
  IF v_others + NEW.amount > v_original.amount THEN
    RAISE EXCEPTION 'A soma dos estornos passa do valor da despesa.' USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_transaction_reversal ON public.transactions;
CREATE TRIGGER trg_validate_transaction_reversal
  BEFORE INSERT OR UPDATE OF is_reversal, reversal_of_id, category_id, amount, status, transaction_type, company_id
  ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.validate_transaction_reversal();

-- ----------------------------------------------------------------------------
-- 3. Decisão de linha do extrato grava também a marca e o vínculo
-- (mesmo corpo da 0012, com is_reversal e reversal_of_id em `create`)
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
        external_source, external_ref, external_role,
        is_reversal, reversal_of_id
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
        v_row->>'external_role',
        COALESCE((v_row->>'is_reversal')::boolean, FALSE),
        (v_row->>'reversal_of_id')::uuid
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
-- O código antigo soma um estorno já marcado na categoria de despesa. Antes, listar
--   SELECT id, category_id FROM public.transactions WHERE is_reversal;
-- e, com o ok do titular, zerar a categoria deles. As colunas podem ficar. Para remover:
-- DROP TRIGGER IF EXISTS trg_validate_transaction_reversal ON public.transactions;
-- DROP FUNCTION IF EXISTS public.validate_transaction_reversal();
-- Reaplicar resolve_statement_line da 0012 e só então:
-- DROP INDEX IF EXISTS public.idx_transactions_reversal_of;
-- ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS chk_transactions_reversal;
-- ALTER TABLE public.transactions DROP COLUMN IF EXISTS reversal_of_id, DROP COLUMN IF EXISTS is_reversal;
-- ----------------------------------------------------------------------------
