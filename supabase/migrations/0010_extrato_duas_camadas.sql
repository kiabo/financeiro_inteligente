-- ============================================================================
-- 0010 — Extrato em duas camadas (spec 008)
-- Aplicar MANUALMENTE no SQL Editor do Supabase (o mesmo banco serve h-cfo e cfo).
-- Aplicar ANTES de publicar o código que usa estas colunas e a função.
-- Idempotente: pode ser executada mais de uma vez.
-- Só ADICIONA (colunas anuláveis, duas tabelas, uma categoria, uma função): o código
-- que está em produção continua funcionando depois desta migration.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Camada de extrato: tipo de operação, chave anti-duplicidade e saldo da fonte
-- ----------------------------------------------------------------------------
ALTER TABLE public.reconciliation_items
  ADD COLUMN IF NOT EXISTS operation_type TEXT,
  ADD COLUMN IF NOT EXISTS line_key       TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_reconciliation_items_operation_type'
      AND conrelid = 'public.reconciliation_items'::regclass
  ) THEN
    ALTER TABLE public.reconciliation_items
      ADD CONSTRAINT chk_reconciliation_items_operation_type CHECK (
        operation_type IS NULL OR operation_type IN (
          'charge_receipt', 'fee', 'refund', 'transfer', 'bill_payment', 'pix_sent', 'withdrawal',
          'purchase', 'account_fee', 'advance', 'loan', 'investment', 'yield', 'other'
        )
      );
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reconciliation_items_line_key
  ON public.reconciliation_items (tenant_id, account_id, line_key)
  WHERE line_key IS NOT NULL;

ALTER TABLE public.bank_statement_imports
  ADD COLUMN IF NOT EXISTS source_balance      NUMERIC(14, 2),
  ADD COLUMN IF NOT EXISTS source_balance_date DATE;

-- Correção: a versão anterior conferia todos os vínculos a cada UPDATE. Ao excluir um
-- lançamento conciliado, o banco zera um vínculo por vez, o outro ainda apontava para o
-- lançamento já excluído e a exclusão falhava. Agora confere só o vínculo que mudou.
CREATE OR REPLACE FUNCTION public.validate_reconciliation_item_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.bank_statement_imports bi
    WHERE bi.id = NEW.import_id AND bi.tenant_id = NEW.tenant_id AND bi.account_id = NEW.account_id
  ) THEN
    -- Na exclusão em cascata a importação já não existe: não há o que conferir
    IF TG_OP = 'INSERT' OR NEW.import_id IS DISTINCT FROM OLD.import_id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.account_id IS DISTINCT FROM OLD.account_id THEN
      RAISE EXCEPTION 'Linha de conciliação inválida para a importação/tenant.'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;

  IF NEW.matched_transaction_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.matched_transaction_id IS DISTINCT FROM OLD.matched_transaction_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.transactions t
       WHERE t.id = NEW.matched_transaction_id AND t.tenant_id = NEW.tenant_id
     ) THEN
    RAISE EXCEPTION 'Lançamento sugerido pertence a outro tenant.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NEW.resolved_transaction_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.resolved_transaction_id IS DISTINCT FROM OLD.resolved_transaction_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.transactions t
       WHERE t.id = NEW.resolved_transaction_id AND t.tenant_id = NEW.tenant_id
     ) THEN
    RAISE EXCEPTION 'Lançamento conciliado pertence a outro tenant.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Ligações linha do extrato <-> lançamentos
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.statement_line_links (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  item_id        UUID NOT NULL REFERENCES public.reconciliation_items(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  account_id     UUID NOT NULL REFERENCES public.financial_accounts(id) ON DELETE CASCADE,
  origin         TEXT NOT NULL DEFAULT 'linked' CHECK (origin IN ('linked', 'created')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Um lançamento só é coberto uma vez em cada conta (a transferência tem uma vez em cada ponta)
  CONSTRAINT uq_statement_line_links_tx UNIQUE (tenant_id, account_id, transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_statement_line_links_item ON public.statement_line_links (item_id);
CREATE INDEX IF NOT EXISTS idx_statement_line_links_transaction ON public.statement_line_links (transaction_id);

CREATE OR REPLACE FUNCTION public.validate_statement_line_link_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.reconciliation_items i
    WHERE i.id = NEW.item_id AND i.tenant_id = NEW.tenant_id AND i.account_id = NEW.account_id
  ) OR NOT EXISTS (
    SELECT 1 FROM public.transactions t WHERE t.id = NEW.transaction_id AND t.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Ligação de extrato inválida para o tenant.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_statement_line_link ON public.statement_line_links;
CREATE TRIGGER trg_validate_statement_line_link
  BEFORE INSERT OR UPDATE ON public.statement_line_links
  FOR EACH ROW EXECUTE FUNCTION public.validate_statement_line_link_tenant();

-- Se o último lançamento ligado for excluído, a linha volta para a fila de revisão
CREATE OR REPLACE FUNCTION public.reopen_unlinked_statement_line()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.statement_line_links l WHERE l.item_id = OLD.item_id) THEN
    UPDATE public.reconciliation_items
       SET resolution = 'pending', resolved_at = NULL
     WHERE id = OLD.item_id AND resolution IN ('confirmed', 'created');
    UPDATE public.bank_statement_imports b
       SET status = 'reconciling'
      FROM public.reconciliation_items i
     WHERE i.id = OLD.item_id AND b.id = i.import_id AND i.resolution = 'pending';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_reopen_unlinked_statement_line ON public.statement_line_links;
CREATE TRIGGER trg_reopen_unlinked_statement_line
  AFTER DELETE ON public.statement_line_links
  FOR EACH ROW EXECUTE FUNCTION public.reopen_unlinked_statement_line();

-- A tela antiga resolve a linha gravando só `resolved_transaction_id`: cria a ligação por ela
CREATE OR REPLACE FUNCTION public.link_resolved_statement_line()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.resolution IN ('confirmed', 'created') AND NEW.resolved_transaction_id IS NOT NULL
     AND NEW.resolved_transaction_id IS DISTINCT FROM OLD.resolved_transaction_id THEN
    INSERT INTO public.statement_line_links (tenant_id, item_id, transaction_id, account_id, origin)
    VALUES (NEW.tenant_id, NEW.id, NEW.resolved_transaction_id, NEW.account_id,
            CASE WHEN NEW.resolution = 'created' THEN 'created' ELSE 'linked' END)
    ON CONFLICT (tenant_id, account_id, transaction_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_link_resolved_statement_line ON public.reconciliation_items;
CREATE TRIGGER trg_link_resolved_statement_line
  AFTER UPDATE ON public.reconciliation_items
  FOR EACH ROW EXECUTE FUNCTION public.link_resolved_statement_line();

-- O que já tinha sido conciliado
INSERT INTO public.statement_line_links (tenant_id, item_id, transaction_id, account_id, origin)
SELECT i.tenant_id, i.id, i.resolved_transaction_id, i.account_id,
       CASE WHEN i.resolution = 'created' THEN 'created' ELSE 'linked' END
  FROM public.reconciliation_items i
 WHERE i.resolution IN ('confirmed', 'created') AND i.resolved_transaction_id IS NOT NULL
ON CONFLICT (tenant_id, account_id, transaction_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Regras criadas pelo titular
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.statement_rules (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id       UUID REFERENCES public.financial_accounts(id) ON DELETE CASCADE, -- nulo = todas
  direction        TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  match_text       TEXT NOT NULL CHECK (char_length(trim(match_text)) BETWEEN 3 AND 200),
  operation_type   TEXT NOT NULL CHECK (operation_type IN (
                     'charge_receipt', 'fee', 'refund', 'transfer', 'bill_payment', 'pix_sent', 'withdrawal',
                     'purchase', 'account_fee', 'advance', 'loan', 'investment', 'yield', 'other'
                   )),
  category_id      UUID REFERENCES public.categories(id) ON DELETE CASCADE,
  other_account_id UUID REFERENCES public.financial_accounts(id) ON DELETE CASCADE,
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_statement_rules_match
  ON public.statement_rules (tenant_id, COALESCE(account_id, '00000000-0000-0000-0000-000000000000'::uuid), direction, match_text);

DROP TRIGGER IF EXISTS trg_statement_rules_updated_at ON public.statement_rules;
CREATE TRIGGER trg_statement_rules_updated_at
  BEFORE UPDATE ON public.statement_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.validate_statement_rule_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.account_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.financial_accounts fa WHERE fa.id = NEW.account_id AND fa.tenant_id = NEW.tenant_id))
     OR (NEW.other_account_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.financial_accounts fa WHERE fa.id = NEW.other_account_id AND fa.tenant_id = NEW.tenant_id))
     OR (NEW.category_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.categories c WHERE c.id = NEW.category_id AND c.tenant_id = NEW.tenant_id))
  THEN
    RAISE EXCEPTION 'Regra de extrato inválida para o tenant.'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_statement_rule ON public.statement_rules;
CREATE TRIGGER trg_validate_statement_rule
  BEFORE INSERT OR UPDATE ON public.statement_rules
  FOR EACH ROW EXECUTE FUNCTION public.validate_statement_rule_tenant();

-- ----------------------------------------------------------------------------
-- 4. RLS e permissões
-- ----------------------------------------------------------------------------
ALTER TABLE public.statement_line_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.statement_line_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.statement_rules      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.statement_rules      FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS statement_line_links_tenant_all ON public.statement_line_links;
CREATE POLICY statement_line_links_tenant_all ON public.statement_line_links
  FOR ALL USING (public.is_authorized_tenant(tenant_id)) WITH CHECK (public.is_authorized_tenant(tenant_id));

DROP POLICY IF EXISTS statement_rules_tenant_all ON public.statement_rules;
CREATE POLICY statement_rules_tenant_all ON public.statement_rules
  FOR ALL USING (public.is_authorized_tenant(tenant_id)) WITH CHECK (public.is_authorized_tenant(tenant_id));

REVOKE ALL ON public.statement_line_links FROM anon, authenticated;
GRANT SELECT, DELETE ON public.statement_line_links TO authenticated;
GRANT INSERT (tenant_id, item_id, transaction_id, account_id, origin) ON public.statement_line_links TO authenticated;

REVOKE ALL ON public.statement_rules FROM anon, authenticated;
GRANT SELECT, DELETE ON public.statement_rules TO authenticated;
GRANT INSERT (tenant_id, account_id, direction, match_text, operation_type, category_id, other_account_id, is_active)
  ON public.statement_rules TO authenticated;
GRANT UPDATE (account_id, direction, match_text, operation_type, category_id, other_account_id, is_active)
  ON public.statement_rules TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Categoria 7.3 "Distribuição de Lucros" (fora da DRE)
-- ----------------------------------------------------------------------------
INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
SELECT p.tenant_id, p.company_id, p.id, '7.3', 'Distribuição de Lucros', 'financial_movement', 'outflow', TRUE
  FROM public.categories p
 WHERE p.code = '7.0'
ON CONFLICT (company_id, code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.seed_default_categories_for_company(
  p_tenant_id  UUID,
  p_company_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rev_id   UUID;
  v_ded_id   UUID;
  v_cost_id  UUID;
  v_fix_id   UUID;
  v_var_id   UUID;
  v_capex_id UUID;
  v_mov_id   UUID;
BEGIN
  IF EXISTS (SELECT 1 FROM public.categories WHERE company_id = p_company_id) THEN
    RETURN;
  END IF;

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  VALUES (p_tenant_id, p_company_id, NULL, '1.0', 'Receita Operacional', 'operational_revenue', 'inflow', TRUE)
  RETURNING id INTO v_rev_id;

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system) VALUES
    (p_tenant_id, p_company_id, v_rev_id, '1.1', 'Venda de Produtos', 'operational_revenue', 'inflow', TRUE),
    (p_tenant_id, p_company_id, v_rev_id, '1.2', 'Prestação de Serviços', 'operational_revenue', 'inflow', TRUE),
    (p_tenant_id, p_company_id, v_rev_id, '1.3', 'Receita Recorrente / Assinaturas', 'operational_revenue', 'inflow', TRUE);

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  VALUES (p_tenant_id, p_company_id, NULL, '2.0', 'Deduções & Impostos', 'tax_deduction', 'outflow', TRUE)
  RETURNING id INTO v_ded_id;

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system) VALUES
    (p_tenant_id, p_company_id, v_ded_id, '2.1', 'Impostos sobre Faturamento (DAS / ISS / PIS / COFINS)', 'tax_deduction', 'outflow', TRUE),
    (p_tenant_id, p_company_id, v_ded_id, '2.2', 'Taxas de Meios de Pagamento e Gateways', 'tax_deduction', 'outflow', TRUE);

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  VALUES (p_tenant_id, p_company_id, NULL, '3.0', 'Custos Diretos (CPV / CSP)', 'direct_cost', 'outflow', TRUE)
  RETURNING id INTO v_cost_id;

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system) VALUES
    (p_tenant_id, p_company_id, v_cost_id, '3.1', 'Mercadorias, Insumos e Matéria-Prima', 'direct_cost', 'outflow', TRUE),
    (p_tenant_id, p_company_id, v_cost_id, '3.2', 'Infraestrutura Cloud e Licenças Diretas', 'direct_cost', 'outflow', TRUE),
    (p_tenant_id, p_company_id, v_cost_id, '3.3', 'Terceirização Direta e Comissões', 'direct_cost', 'outflow', TRUE);

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  VALUES (p_tenant_id, p_company_id, NULL, '4.0', 'Despesas Fixas', 'fixed_expense', 'outflow', TRUE)
  RETURNING id INTO v_fix_id;

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system) VALUES
    (p_tenant_id, p_company_id, v_fix_id, '4.1', 'Folha de Pagamento, Encargos e Pró-labore', 'fixed_expense', 'outflow', TRUE),
    (p_tenant_id, p_company_id, v_fix_id, '4.2', 'Ocupação, Aluguel e Utilidades', 'fixed_expense', 'outflow', TRUE),
    (p_tenant_id, p_company_id, v_fix_id, '4.3', 'Software Administrativo e Contabilidade', 'fixed_expense', 'outflow', TRUE);

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  VALUES (p_tenant_id, p_company_id, NULL, '5.0', 'Despesas Variáveis', 'variable_expense', 'outflow', TRUE)
  RETURNING id INTO v_var_id;

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system) VALUES
    (p_tenant_id, p_company_id, v_var_id, '5.1', 'Marketing, Mídia Paga e Aquisição (CAC)', 'variable_expense', 'outflow', TRUE),
    (p_tenant_id, p_company_id, v_var_id, '5.2', 'Fretes, Logística e Viagens Comerciais', 'variable_expense', 'outflow', TRUE);

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  VALUES (p_tenant_id, p_company_id, NULL, '6.0', 'Investimentos / CAPEX', 'capex', 'outflow', TRUE)
  RETURNING id INTO v_capex_id;

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system) VALUES
    (p_tenant_id, p_company_id, v_capex_id, '6.1', 'Equipamentos, Hardware e Obras', 'capex', 'outflow', TRUE),
    (p_tenant_id, p_company_id, v_capex_id, '6.2', 'Desenvolvimento e Ativos Intangíveis', 'capex', 'outflow', TRUE);

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  VALUES (p_tenant_id, p_company_id, NULL, '7.0', 'Movimentação Financeira', 'financial_movement', 'neutral', TRUE)
  RETURNING id INTO v_mov_id;

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system) VALUES
    (p_tenant_id, p_company_id, v_mov_id, '7.1', 'Transferência Interna entre Contas', 'financial_movement', 'neutral', TRUE),
    (p_tenant_id, p_company_id, v_mov_id, '7.2', 'Aplicação e Resgate Financeiro', 'financial_movement', 'neutral', TRUE),
    (p_tenant_id, p_company_id, v_mov_id, '7.3', 'Distribuição de Lucros', 'financial_movement', 'outflow', TRUE);
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Decidir uma linha do extrato numa só transação
-- p_actions:
--   {"resolution": "apply" | "ignore", "operation_type": "...",
--    "create": [ {company_id, account_id, destination_account_id, category_id, product_service_id,
--                 project_id, transaction_type, status, description, counterparty_name, amount,
--                 competence_date, due_date, payment_date, notes} ],
--    "link":   [ {"transaction_id": "...", "settle": true, "amount": 0.00} ]}
-- SECURITY INVOKER: a RLS continua valendo para quem chama.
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
        transaction_type, status, description, counterparty_name, amount, competence_date, due_date, payment_date, notes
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
        v_row->>'notes'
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
GRANT EXECUTE ON FUNCTION public.resolve_statement_line(UUID, JSONB) TO authenticated;

-- ----------------------------------------------------------------------------
-- ROLLBACK (executar manualmente, se necessário — só depois de reverter o código):
--
-- DROP FUNCTION IF EXISTS public.resolve_statement_line(UUID, JSONB);
-- DROP TRIGGER IF EXISTS trg_link_resolved_statement_line ON public.reconciliation_items;
-- DROP FUNCTION IF EXISTS public.link_resolved_statement_line();
-- DROP TABLE IF EXISTS public.statement_line_links;
-- DROP TABLE IF EXISTS public.statement_rules;
-- DROP FUNCTION IF EXISTS public.reopen_unlinked_statement_line();
-- DROP FUNCTION IF EXISTS public.validate_statement_line_link_tenant();
-- DROP FUNCTION IF EXISTS public.validate_statement_rule_tenant();
-- DROP INDEX IF EXISTS public.uq_reconciliation_items_line_key;
-- ALTER TABLE public.reconciliation_items DROP CONSTRAINT IF EXISTS chk_reconciliation_items_operation_type;
-- ALTER TABLE public.reconciliation_items DROP COLUMN IF EXISTS line_key, DROP COLUMN IF EXISTS operation_type;
-- ALTER TABLE public.bank_statement_imports DROP COLUMN IF EXISTS source_balance_date, DROP COLUMN IF EXISTS source_balance;
-- (a categoria 7.3 e a correção de validate_reconciliation_item_tenant podem ficar.)
