-- ============================================================================
-- 0013 — Categoria "4.4 Refeições e Alimentação" nas empresas (spec 013)
-- Aplicar pelo SQL Editor. Idempotente: pode rodar mais de uma vez.
-- ============================================================================

-- 1. Empresas novas nascem com a 4.4 (corpo da 0010, com a linha a mais).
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
    (p_tenant_id, p_company_id, v_fix_id, '4.3', 'Software Administrativo e Contabilidade', 'fixed_expense', 'outflow', TRUE),
    (p_tenant_id, p_company_id, v_fix_id, '4.4', 'Refeições e Alimentação', 'fixed_expense', 'outflow', TRUE);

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

-- 2. Empresas já cadastradas. O Pessoal tem o próprio plano de contas e fica de fora.
INSERT INTO public.categories (tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
SELECT p.tenant_id, p.company_id, p.id, '4.4', 'Refeições e Alimentação', 'fixed_expense', 'outflow', TRUE
  FROM public.categories p
  JOIN public.companies c ON c.id = p.company_id AND c.kind = 'business'
 WHERE p.code = '4.0'
ON CONFLICT (company_id, code) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Rollback
-- Restaurar seed_default_categories_for_company como está na 0010 e, só enquanto
-- nenhum lançamento usar a categoria:
-- DELETE FROM public.categories c
--  WHERE c.code = '4.4' AND c.is_system
--    AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.category_id = c.id);
-- ----------------------------------------------------------------------------
