-- ============================================================================
-- 0011 — Contas pessoais separadas das empresas (spec 012)
-- Aplicar MANUALMENTE no SQL Editor do Supabase (o mesmo banco serve h-cfo e cfo).
-- Aplicar ANTES de publicar o código que usa estas colunas.
-- Idempotente: pode ser executada mais de uma vez.
-- Só adiciona (colunas, categoria 7.4, triggers) e afrouxa uma regra (CNPJ deixa de ser
-- obrigatório no perfil pessoal): o código que está em produção continua funcionando.
-- O perfil pessoal só deve ser criado depois de o código novo estar no cfo.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Perfil pessoal é uma linha de companies, com CPF, um por login
-- ----------------------------------------------------------------------------
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'business',
  ADD COLUMN IF NOT EXISTS cpf  CHAR(11);

ALTER TABLE public.companies ALTER COLUMN cnpj DROP NOT NULL;

ALTER TABLE public.companies DROP CONSTRAINT IF EXISTS chk_companies_kind_document;
ALTER TABLE public.companies ADD CONSTRAINT chk_companies_kind_document CHECK (
  (kind = 'business' AND cnpj IS NOT NULL AND cpf IS NULL)
  OR (kind = 'personal' AND cpf IS NOT NULL AND cpf ~ '^[0-9]{11}$' AND cnpj IS NULL AND group_id IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_companies_one_personal
  ON public.companies (tenant_id) WHERE kind = 'personal';

CREATE OR REPLACE FUNCTION public.keep_company_kind()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'Não é possível transformar uma empresa em perfil pessoal, nem o contrário.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_keep_company_kind ON public.companies;
CREATE TRIGGER trg_keep_company_kind
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.keep_company_kind();

-- ----------------------------------------------------------------------------
-- 2. Token fixo PES_01 (não consome a numeração EMP_) e CPF no cofre
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_immutable_analytical_token()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entity_type public.vault_entity_type;
BEGIN
  v_entity_type := CASE TG_TABLE_NAME
    WHEN 'business_groups'    THEN 'group'::public.vault_entity_type
    WHEN 'companies'          THEN 'company'::public.vault_entity_type
    WHEN 'financial_accounts' THEN 'account'::public.vault_entity_type
  END;

  IF TG_OP = 'INSERT' THEN
    -- IF aninhado: as outras tabelas que usam esta função não têm a coluna `kind`
    IF TG_TABLE_NAME = 'companies' THEN
      IF NEW.kind = 'personal' THEN
        -- Perfil recriado: a entrada arquivada do anterior liberaria o token
        DELETE FROM public.anonymization_vault
         WHERE tenant_id = NEW.tenant_id AND analytical_token = 'PES_01' AND is_archived;
        NEW.analytical_token := 'PES_01';
        RETURN NEW;
      END IF;
    END IF;
    NEW.analytical_token := public.next_analytical_token(NEW.tenant_id, v_entity_type);
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.analytical_token IS DISTINCT FROM OLD.analytical_token THEN
      RAISE EXCEPTION 'Token analítico é imutável após criação.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_entity_to_vault_and_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entity_type  public.vault_entity_type;
  v_tenant_id    UUID;
  v_entity_id    UUID;
  v_token        TEXT;
  v_label        TEXT;
  v_identifier   TEXT;
  v_aliases      TEXT[];
  v_action       public.audit_action;
BEGIN
  v_entity_type := CASE TG_TABLE_NAME
    WHEN 'business_groups'    THEN 'group'::public.vault_entity_type
    WHEN 'companies'          THEN 'company'::public.vault_entity_type
    WHEN 'financial_accounts' THEN 'account'::public.vault_entity_type
  END;

  IF TG_OP = 'DELETE' THEN
    v_tenant_id := OLD.tenant_id;
    v_entity_id := OLD.id;
    v_token     := OLD.analytical_token;
    v_action    := 'entity.deleted';

    UPDATE public.anonymization_vault
       SET is_archived = TRUE,
           updated_at  = now()
     WHERE tenant_id   = v_tenant_id
       AND entity_type = v_entity_type
       AND entity_id   = v_entity_id;

    INSERT INTO public.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, analytical_token, metadata)
    VALUES (
      v_tenant_id,
      auth.uid(),
      v_action,
      v_entity_type::TEXT,
      v_entity_id,
      v_token,
      jsonb_build_object('archived_in_vault', TRUE)
    );

    RETURN OLD;
  END IF;

  v_tenant_id := NEW.tenant_id;
  v_entity_id := NEW.id;
  v_token     := NEW.analytical_token;
  v_action    := CASE WHEN TG_OP = 'INSERT' THEN 'entity.created' ELSE 'entity.updated' END;

  IF TG_TABLE_NAME = 'business_groups' THEN
    v_label      := NEW.name;
    v_identifier := NULL;
    v_aliases    := ARRAY[]::TEXT[];
  ELSIF TG_TABLE_NAME = 'companies' THEN
    v_label      := COALESCE(NULLIF(trim(NEW.trade_name), ''), NEW.legal_name);
    v_identifier := COALESCE(NEW.cnpj::TEXT, NEW.cpf::TEXT);
    v_aliases    := CASE
      WHEN NEW.trade_name IS NOT NULL AND trim(NEW.trade_name) <> '' AND NEW.trade_name <> NEW.legal_name
        THEN ARRAY[NEW.legal_name, NEW.trade_name]
      ELSE ARRAY[NEW.legal_name]
    END;
  ELSIF TG_TABLE_NAME = 'financial_accounts' THEN
    v_label      := NEW.name;
    v_identifier := NEW.last_four;
    v_aliases    := CASE
      WHEN NEW.institution_name IS NOT NULL AND trim(NEW.institution_name) <> ''
        THEN ARRAY[NEW.institution_name]
      ELSE ARRAY[]::TEXT[]
    END;
  END IF;

  INSERT INTO public.anonymization_vault (
    tenant_id,
    entity_type,
    entity_id,
    analytical_token,
    real_label,
    sensitive_identifier,
    secondary_aliases,
    is_archived
  )
  VALUES (
    v_tenant_id,
    v_entity_type,
    v_entity_id,
    v_token,
    v_label,
    v_identifier,
    v_aliases,
    FALSE
  )
  ON CONFLICT (tenant_id, entity_type, entity_id)
  DO UPDATE SET
    real_label           = EXCLUDED.real_label,
    sensitive_identifier = EXCLUDED.sensitive_identifier,
    secondary_aliases    = EXCLUDED.secondary_aliases,
    is_archived          = FALSE,
    updated_at           = now();

  INSERT INTO public.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, analytical_token, metadata)
  VALUES (
    v_tenant_id,
    auth.uid(),
    v_action,
    v_entity_type::TEXT,
    v_entity_id,
    v_token,
    jsonb_build_object('op', TG_OP)
  );

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Plano de categorias: pessoa física, e 7.4 (aporte/empréstimo) nas empresas
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_personal_categories(p_tenant_id UUID, p_company_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.categories WHERE company_id = p_company_id) THEN
    RETURN;
  END IF;

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  SELECT p_tenant_id, p_company_id, NULL, v.code, v.name, v.group_type::public.category_group_type,
         v.direction::public.category_direction, TRUE
    FROM (VALUES
      ('1.0', 'Rendas',                 'operational_revenue', 'inflow'),
      ('2.0', 'Impostos',               'tax_deduction',       'outflow'),
      ('4.0', 'Despesas Fixas',         'fixed_expense',       'outflow'),
      ('5.0', 'Dia a Dia',              'variable_expense',    'outflow'),
      ('7.0', 'Movimentação Financeira','financial_movement',  'neutral'),
      ('8.0', 'Resultado Financeiro',   'financial_expense',   'neutral')
    ) AS v(code, name, group_type, direction);

  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  SELECT p_tenant_id, p_company_id, p.id, v.code, v.name, v.group_type::public.category_group_type,
         v.direction::public.category_direction, TRUE
    FROM (VALUES
      ('1.0', '1.1', 'Salário e Pró-labore',                  'operational_revenue', 'inflow'),
      ('1.0', '1.2', 'Lucros Recebidos',                      'operational_revenue', 'inflow'),
      ('1.0', '1.3', 'Outras Rendas',                         'operational_revenue', 'inflow'),
      ('2.0', '2.1', 'Impostos e Taxas',                      'tax_deduction',       'outflow'),
      ('4.0', '4.1', 'Moradia',                               'fixed_expense',       'outflow'),
      ('4.0', '4.2', 'Saúde',                                 'fixed_expense',       'outflow'),
      ('4.0', '4.3', 'Educação',                              'fixed_expense',       'outflow'),
      ('5.0', '5.1', 'Mercado e Alimentação',                 'variable_expense',    'outflow'),
      ('5.0', '5.2', 'Transporte',                            'variable_expense',    'outflow'),
      ('5.0', '5.3', 'Lazer',                                 'variable_expense',    'outflow'),
      ('5.0', '5.4', 'Outros Gastos',                         'variable_expense',    'outflow'),
      ('7.0', '7.1', 'Transferência entre Contas',            'financial_movement',  'neutral'),
      ('7.0', '7.2', 'Aplicação, Resgate e Principal',        'financial_movement',  'neutral'),
      ('7.0', '7.4', 'Aporte e Empréstimo à Empresa',         'financial_movement',  'neutral'),
      ('8.0', '8.1', 'Rendimentos',                           'financial_income',    'inflow'),
      ('8.0', '8.2', 'Juros, Multas e Encargos',              'financial_expense',   'outflow')
    ) AS v(parent_code, code, name, group_type, direction)
    JOIN public.categories p ON p.company_id = p_company_id AND p.code = v.parent_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.seed_owner_funding_category(p_tenant_id UUID, p_company_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
  SELECT p_tenant_id, p_company_id, p.id, '7.4', 'Aporte e Empréstimo do Titular', 'financial_movement', 'neutral', TRUE
    FROM public.categories p
   WHERE p.company_id = p_company_id AND p.code = '7.0'
  ON CONFLICT (company_id, code) DO NOTHING;
$$;

REVOKE ALL ON FUNCTION public.seed_personal_categories(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.seed_owner_funding_category(UUID, UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_fn_seed_company_categories()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.kind = 'personal' THEN
    PERFORM public.seed_personal_categories(NEW.tenant_id, NEW.id);
  ELSE
    PERFORM public.seed_default_categories_for_company(NEW.tenant_id, NEW.id);
    PERFORM public.seed_financial_result_categories_for_company(NEW.tenant_id, NEW.id);
    PERFORM public.seed_owner_funding_category(NEW.tenant_id, NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

SELECT public.seed_owner_funding_category(c.tenant_id, c.id)
  FROM public.companies c
 WHERE c.kind = 'business';

-- ----------------------------------------------------------------------------
-- 4. Movimento entre empresa e Pessoal: lançamentos espelhados
-- `off_statement`: ponta de um lado cujo banco não se moveu (não aparece no extrato dele)
-- ----------------------------------------------------------------------------
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS cross_movement_id UUID,
  ADD COLUMN IF NOT EXISTS cross_kind        TEXT,
  ADD COLUMN IF NOT EXISTS off_statement     BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS chk_transactions_cross_movement;
ALTER TABLE public.transactions ADD CONSTRAINT chk_transactions_cross_movement CHECK (
  (cross_movement_id IS NULL AND cross_kind IS NULL AND NOT off_statement)
  OR (cross_movement_id IS NOT NULL AND cross_kind IS NOT NULL AND transaction_type <> 'transfer'
      AND cross_kind IN ('prolabore', 'profit_distribution', 'contribution', 'owner_loan',
                         'contribution_return', 'loan_return', 'company_paid_personal', 'owner_paid_company'))
);

CREATE INDEX IF NOT EXISTS idx_transactions_cross_movement
  ON public.transactions (tenant_id, cross_movement_id) WHERE cross_movement_id IS NOT NULL;

-- Excluir uma ponta exclui as outras (a recursão termina quando não há mais linhas)
CREATE OR REPLACE FUNCTION public.delete_cross_movement_siblings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.transactions
   WHERE tenant_id = OLD.tenant_id AND cross_movement_id = OLD.cross_movement_id;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_delete_cross_movement ON public.transactions;
CREATE TRIGGER trg_delete_cross_movement
  AFTER DELETE ON public.transactions
  FOR EACH ROW WHEN (OLD.cross_movement_id IS NOT NULL)
  EXECUTE FUNCTION public.delete_cross_movement_siblings();

-- Corrigir valor, competência, vencimento ou situação vale para todas as pontas.
-- A data de pagamento de outra conta de banco não muda: cada extrato tem a sua.
-- A recursão termina quando nenhuma irmã está diferente.
CREATE OR REPLACE FUNCTION public.sync_cross_movement_siblings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  UPDATE public.transactions s
     SET amount          = NEW.amount,
         competence_date = NEW.competence_date,
         due_date        = NEW.due_date,
         status          = NEW.status,
         payment_date    = CASE
                             WHEN NEW.status <> 'paid' THEN NULL
                             WHEN s.off_statement OR s.payment_date IS NULL THEN NEW.payment_date
                             ELSE s.payment_date
                           END
   WHERE s.tenant_id = NEW.tenant_id
     AND s.cross_movement_id = NEW.cross_movement_id
     AND s.id <> NEW.id
     AND (s.amount, s.competence_date, s.due_date, s.status)
         IS DISTINCT FROM (NEW.amount, NEW.competence_date, NEW.due_date, NEW.status);

  -- Pontas fora do extrato acompanham a data da ponta que passou pelo banco
  IF NOT NEW.off_statement AND NEW.status = 'paid' THEN
    UPDATE public.transactions s
       SET payment_date = NEW.payment_date
     WHERE s.tenant_id = NEW.tenant_id
       AND s.cross_movement_id = NEW.cross_movement_id
       AND s.off_statement
       AND s.payment_date IS DISTINCT FROM NEW.payment_date;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_cross_movement ON public.transactions;
CREATE TRIGGER trg_sync_cross_movement
  AFTER UPDATE OF amount, competence_date, due_date, status, payment_date ON public.transactions
  FOR EACH ROW WHEN (NEW.cross_movement_id IS NOT NULL)
  EXECUTE FUNCTION public.sync_cross_movement_siblings();

-- Uma transferência nunca liga uma conta pessoal a uma conta de empresa
CREATE OR REPLACE FUNCTION public.refuse_cross_space_transfer()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (SELECT COUNT(DISTINCT c.kind)
        FROM public.financial_accounts fa
        JOIN public.companies c ON c.id = fa.company_id
       WHERE fa.id IN (NEW.account_id, NEW.destination_account_id)) > 1 THEN
    RAISE EXCEPTION 'Entre empresa e Pessoal use o movimento entre os dois lados, não uma transferência.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_refuse_cross_space_transfer ON public.transactions;
CREATE TRIGGER trg_refuse_cross_space_transfer
  BEFORE INSERT OR UPDATE OF account_id, destination_account_id, transaction_type ON public.transactions
  FOR EACH ROW WHEN (NEW.transaction_type = 'transfer')
  EXECUTE FUNCTION public.refuse_cross_space_transfer();

-- ----------------------------------------------------------------------------
-- 5. Decisão de linha do extrato grava também o movimento espelhado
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
        cross_movement_id, cross_kind, off_statement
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
        COALESCE((v_row->>'off_statement')::boolean, FALSE)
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
-- ROLLBACK (executar manualmente, se necessário — só depois de reverter o código, e somente
-- sem perfil pessoal cadastrado: o código antigo o mostraria como empresa):
--
-- DROP TRIGGER IF EXISTS trg_refuse_cross_space_transfer ON public.transactions;
-- DROP TRIGGER IF EXISTS trg_sync_cross_movement ON public.transactions;
-- DROP TRIGGER IF EXISTS trg_delete_cross_movement ON public.transactions;
-- DROP TRIGGER IF EXISTS trg_keep_company_kind ON public.companies;
-- DROP FUNCTION IF EXISTS public.refuse_cross_space_transfer();
-- DROP FUNCTION IF EXISTS public.sync_cross_movement_siblings();
-- DROP FUNCTION IF EXISTS public.delete_cross_movement_siblings();
-- DROP FUNCTION IF EXISTS public.keep_company_kind();
-- Reaplicar: assign_immutable_analytical_token e sync_entity_to_vault_and_audit (0001),
-- trg_fn_seed_company_categories (0004) e resolve_statement_line (0010).
-- DROP FUNCTION IF EXISTS public.seed_personal_categories(UUID, UUID);
-- DROP FUNCTION IF EXISTS public.seed_owner_funding_category(UUID, UUID);
-- (as colunas novas e a categoria 7.4 podem ficar.)
