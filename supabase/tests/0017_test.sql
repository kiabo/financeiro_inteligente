-- Verificações da 0017. Rodar num Postgres DESCARTÁVEL, depois de supabase_stub.sql, 0001–0009, 0010_seed, 0010–0016 e
-- 0017 (duas vezes). Qualquer falha interrompe com "FALHA".
CREATE OR REPLACE FUNCTION public.t_check(ok BOOLEAN, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHA: %', what; END IF; RAISE NOTICE 'ok %', what; END $$;
CREATE OR REPLACE FUNCTION public.t_refused(q TEXT, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'ok % (%)', what, SQLERRM; RETURN; END;
  RAISE EXCEPTION 'FALHA: aceitou %', what;
END $$;

-- Primeira subcategoria do grupo na empresa
CREATE OR REPLACE FUNCTION public.t_cat(p_company UUID, p_group TEXT) RETURNS UUID LANGUAGE sql STABLE AS $$
  SELECT id FROM public.categories
   WHERE company_id = p_company AND group_type::text = p_group AND parent_id IS NOT NULL ORDER BY code LIMIT 1 $$;
-- Saída (despesa) e entrada marcada como estorno, na conta 1 da empresa A
CREATE OR REPLACE FUNCTION public.t_exp(n INT, p_amount NUMERIC) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.transactions (id, tenant_id, company_id, account_id, category_id, transaction_type, status, description, amount, competence_date, due_date, payment_date)
  VALUES (('17000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a',
    'ac000000-0000-0000-0000-00000000000a', public.t_cat('c0000000-0000-0000-0000-00000000000a', 'variable_expense'), 'expense', 'paid',
    'Despesa ' || n, p_amount, '2026-12-09', '2026-12-09', '2026-12-09') $$;
CREATE OR REPLACE FUNCTION public.t_rev(n INT, p_amount NUMERIC, p_of INT, p_status TEXT DEFAULT 'paid') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.transactions (id, tenant_id, company_id, account_id, category_id, transaction_type, status, description, amount, competence_date, due_date, payment_date, is_reversal, reversal_of_id)
  VALUES (('17000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a',
    'ac000000-0000-0000-0000-00000000000a', public.t_cat('c0000000-0000-0000-0000-00000000000a', 'variable_expense'), 'income', p_status::public.transaction_status,
    'Devolução ' || n, p_amount, '2026-12-09', '2026-12-09', '2026-12-09', TRUE,
    CASE WHEN p_of IS NULL THEN NULL ELSE ('17000000-0000-0000-0000-' || lpad(p_of::text, 12, '0'))::uuid END) $$;
CREATE OR REPLACE FUNCTION public.t_id(n INT) RETURNS UUID LANGUAGE sql IMMUTABLE AS $$
  SELECT ('17000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
GRANT EXECUTE ON FUNCTION public.t_check, public.t_refused, public.t_cat, public.t_exp, public.t_rev, public.t_id TO authenticated, service_role, anon;

SELECT t_check((SELECT count(*) > 0 AND bool_and(NOT is_reversal AND reversal_of_id IS NULL) FROM transactions), 'o que já existia não vira estorno');

-- Uma despesa do titular B, que não pode ser alcançada
INSERT INTO companies (id, tenant_id, legal_name, cnpj, analytical_token) VALUES
  ('c0000000-0000-0000-0000-00000000000f', 'bbbbbbbb-0000-0000-0000-000000000000', 'Teste B', '19131243000197', 'EMP_01');
INSERT INTO financial_accounts (id, tenant_id, company_id, name, account_type, analytical_token) VALUES
  ('ac000000-0000-0000-0000-00000000000f', 'bbbbbbbb-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000f', 'Conta B', 'checking', 'CTA_01');
INSERT INTO transactions (id, tenant_id, company_id, account_id, transaction_type, status, description, amount, competence_date, due_date) VALUES
  (t_id(900), 'bbbbbbbb-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000f', 'ac000000-0000-0000-0000-00000000000f', 'expense', 'pending', 'de outro titular', 99, '2026-12-05', '2026-12-05');

SET ROLE authenticated;
SELECT set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);

-- Outra empresa do mesmo titular, com uma despesa
INSERT INTO companies (id, tenant_id, legal_name, cnpj, analytical_token) VALUES
  ('c0000000-0000-0000-0000-0000000000e7', 'aaaaaaaa-0000-0000-0000-000000000000', 'Descartável', '11444777000161', 'x');
INSERT INTO financial_accounts (id, tenant_id, company_id, name, account_type, analytical_token) VALUES
  ('ac000000-0000-0000-0000-0000000000e7', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000e7', 'Conta', 'checking', 'x');
INSERT INTO transactions (id, tenant_id, company_id, account_id, category_id, transaction_type, status, description, amount, competence_date, due_date, payment_date) VALUES
  (t_id(100), 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000e7', 'ac000000-0000-0000-0000-0000000000e7', t_cat('c0000000-0000-0000-0000-0000000000e7', 'variable_expense'), 'expense', 'paid', 'Despesa de outra empresa', 50, '2026-12-09', '2026-12-09', '2026-12-09');

-- Soma até o valor da despesa
SELECT t_exp(1, 23.20);
SELECT t_rev(2, 10.00, 1);
SELECT t_rev(3, 13.20, 1);
SELECT t_check((SELECT sum(amount) = 23.20 FROM transactions WHERE reversal_of_id = t_id(1)), 'dois estornos parciais fecham a despesa');
SELECT t_refused($q$SELECT t_rev(4, 0.01, 1)$q$, 'estornar além do valor da despesa');
SELECT t_rev(5, 23.20, 1, 'canceled');
SELECT t_refused($q$UPDATE transactions SET status = 'paid' WHERE id = t_id(5)$q$, 'reativar um estorno cancelado que passaria do valor');
SELECT t_refused($q$UPDATE transactions SET amount = 10.01 WHERE id = t_id(2)$q$, 'aumentar o estorno além do valor');
UPDATE transactions SET description = 'Devolução revisada', amount = 10.00, status = 'paid' WHERE id = t_id(2);
SELECT t_check((SELECT description = 'Devolução revisada' FROM transactions WHERE id = t_id(2)), 'editar o estorno sem mudar o valor');

-- Sem vínculo, e nas categorias de despesa
SELECT t_rev(6, 5.00, NULL);
UPDATE transactions SET category_id = t_cat('c0000000-0000-0000-0000-00000000000a', 'financial_expense') WHERE id = t_id(6);
SELECT t_check((SELECT is_reversal FROM transactions WHERE id = t_id(6)), 'estorno sem vínculo em despesa financeira');

SELECT t_refused($q$UPDATE transactions SET category_id = t_cat('c0000000-0000-0000-0000-00000000000a', 'operational_revenue') WHERE id = t_id(6)$q$, 'estorno em categoria de receita');
SELECT t_refused($q$UPDATE transactions SET category_id = t_cat('c0000000-0000-0000-0000-00000000000a', 'financial_movement') WHERE id = t_id(6)$q$, 'estorno em movimentação financeira');
SELECT t_refused($q$UPDATE transactions SET is_reversal = TRUE WHERE id = t_id(1)$q$, 'saída marcada como estorno');
SELECT t_refused($q$UPDATE transactions SET is_reversal = FALSE WHERE id = t_id(2)$q$, 'vínculo sem a marca de estorno');
SELECT t_refused($q$UPDATE transactions SET reversal_of_id = t_id(6) WHERE id = t_id(6)$q$, 'estorno de si mesmo');
SELECT t_refused($q$UPDATE transactions SET cross_movement_id = gen_random_uuid(), cross_kind = 'contribution' WHERE id = t_id(6)$q$, 'estorno em movimento entre empresa e Pessoal');
SELECT t_refused($q$UPDATE transactions SET reversal_of_id = t_id(6) WHERE id = t_id(2)$q$, 'vínculo com uma entrada');
SELECT t_refused($q$UPDATE transactions SET reversal_of_id = t_id(900) WHERE id = t_id(6)$q$, 'vínculo com despesa de outro titular');
SELECT t_refused($q$UPDATE transactions SET reversal_of_id = t_id(100) WHERE id = t_id(6)$q$, 'vínculo com despesa de outra empresa');
SELECT t_exp(7, 40);
UPDATE transactions SET status = 'canceled' WHERE id = t_id(7);
SELECT t_refused($q$UPDATE transactions SET reversal_of_id = t_id(7) WHERE id = t_id(6)$q$, 'vínculo com despesa cancelada');

-- Despesa reduzida depois: o estorno ainda pode ser pago e editado
SELECT t_exp(8, 30);
SELECT t_rev(9, 30, 8, 'pending');
UPDATE transactions SET amount = 20 WHERE id = t_id(8);
UPDATE transactions SET status = 'paid', amount = 30 WHERE id = t_id(9);
SELECT t_check((SELECT status = 'paid' FROM transactions WHERE id = t_id(9)), 'pagar o estorno depois de a despesa ser reduzida');

-- Excluir a despesa mantém o estorno, com a categoria
DELETE FROM transactions WHERE id = t_id(8);
SELECT t_check((SELECT is_reversal AND reversal_of_id IS NULL AND category_id IS NOT NULL FROM transactions WHERE id = t_id(9)), 'excluir a despesa desfaz só o vínculo');

-- Excluir a categoria não é barrado
INSERT INTO categories (id, tenant_id, company_id, parent_id, code, name, group_type, direction, is_system)
SELECT t_id(500), 'aaaaaaaa-0000-0000-0000-000000000000', company_id, parent_id, '9.99', 'Descartável', group_type, direction, FALSE
  FROM categories WHERE id = t_cat('c0000000-0000-0000-0000-00000000000a', 'variable_expense');
UPDATE transactions SET category_id = t_id(500) WHERE id = t_id(9);
DELETE FROM categories WHERE id = t_id(500);
SELECT t_check((SELECT is_reversal AND category_id IS NULL FROM transactions WHERE id = t_id(9)), 'excluir a categoria mantém o estorno');

-- Linha do extrato: com e sem os campos novos
INSERT INTO bank_statement_imports (id, tenant_id, company_id, account_id, file_name, file_format, file_sha256) VALUES
  ('b0000000-0000-0000-0000-000000000017', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'extrato 17', 'csv', repeat('7', 64));
INSERT INTO reconciliation_items (id, tenant_id, import_id, account_id, line_index, line_date, amount, match_status)
SELECT t_id(600 + n), 'aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000017',
       'ac000000-0000-0000-0000-00000000000a', n, '2026-12-09', CASE WHEN n = 3 THEN -12 ELSE 12 END, 'unmatched' FROM generate_series(1, 3) n;

SELECT t_exp(10, 12);
SELECT resolve_statement_line(t_id(601), jsonb_build_object('resolution', 'apply', 'create', jsonb_build_array(jsonb_build_object(
  'company_id', 'c0000000-0000-0000-0000-00000000000a', 'account_id', 'ac000000-0000-0000-0000-00000000000a',
  'category_id', t_cat('c0000000-0000-0000-0000-00000000000a', 'variable_expense'), 'transaction_type', 'income', 'status', 'paid',
  'description', 'devolução pelo extrato', 'amount', 12, 'competence_date', '2026-12-09', 'due_date', '2026-12-09', 'payment_date', '2026-12-09',
  'is_reversal', true, 'reversal_of_id', t_id(10)))));
SELECT t_check((SELECT is_reversal AND reversal_of_id = t_id(10) FROM transactions WHERE description = 'devolução pelo extrato'), 'o extrato grava a marca e o vínculo');
SELECT resolve_statement_line(t_id(602), jsonb_build_object('resolution', 'apply', 'create', jsonb_build_array(jsonb_build_object(
  'company_id', 'c0000000-0000-0000-0000-00000000000a', 'account_id', 'ac000000-0000-0000-0000-00000000000a',
  'transaction_type', 'income', 'status', 'paid', 'description', 'entrada comum', 'amount', 12,
  'competence_date', '2026-12-09', 'due_date', '2026-12-09', 'payment_date', '2026-12-09'))));
SELECT t_check((SELECT NOT is_reversal AND reversal_of_id IS NULL FROM transactions WHERE description = 'entrada comum'), 'sem os campos novos grava como antes');

-- Desfazer a importação que criou a despesa: o estorno fica
SELECT resolve_statement_line(t_id(603), jsonb_build_object('resolution', 'apply', 'create', jsonb_build_array(jsonb_build_object(
  'company_id', 'c0000000-0000-0000-0000-00000000000a', 'account_id', 'ac000000-0000-0000-0000-00000000000a',
  'category_id', t_cat('c0000000-0000-0000-0000-00000000000a', 'variable_expense'), 'transaction_type', 'expense', 'status', 'paid',
  'description', 'despesa importada', 'amount', 12, 'competence_date', '2026-12-09', 'due_date', '2026-12-09', 'payment_date', '2026-12-09'))));
SELECT t_rev(11, 12, NULL);
UPDATE transactions SET reversal_of_id = (SELECT id FROM transactions WHERE description = 'despesa importada') WHERE id = t_id(11);
SELECT undo_statement_import('b0000000-0000-0000-0000-000000000017', true);
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE description = 'despesa importada'), 'desfazer apaga a despesa importada');
SELECT t_check((SELECT is_reversal AND reversal_of_id IS NULL FROM transactions WHERE id = t_id(11)), 'o estorno de fora da importação fica');

-- Excluir empresa e perfil que tenham despesa com estorno vinculado
INSERT INTO transactions (id, tenant_id, company_id, account_id, category_id, transaction_type, status, description, amount, competence_date, due_date, payment_date, is_reversal, reversal_of_id) VALUES
  (t_id(101), 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000e7', 'ac000000-0000-0000-0000-0000000000e7', t_cat('c0000000-0000-0000-0000-0000000000e7', 'variable_expense'), 'income', 'paid', 'Devolução', 50, '2026-12-09', '2026-12-09', '2026-12-09', TRUE, t_id(100));
DELETE FROM companies WHERE id = 'c0000000-0000-0000-0000-0000000000e7';
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE id IN (t_id(100), t_id(101))), 'excluir a empresa leva despesa e estorno');

INSERT INTO companies (id, tenant_id, kind, legal_name, cpf, analytical_token) VALUES
  ('c0000000-0000-0000-0000-0000000000f7', 'aaaaaaaa-0000-0000-0000-000000000000', 'personal', 'Titular Teste', '52998224725', 'x');
INSERT INTO financial_accounts (id, tenant_id, company_id, name, account_type, analytical_token) VALUES
  ('ac000000-0000-0000-0000-0000000000f7', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000f7', 'Minha conta', 'checking', 'x');
INSERT INTO transactions (id, tenant_id, company_id, account_id, category_id, transaction_type, status, description, amount, competence_date, due_date, payment_date, is_reversal, reversal_of_id) VALUES
  (t_id(200), 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000f7', 'ac000000-0000-0000-0000-0000000000f7', t_cat('c0000000-0000-0000-0000-0000000000f7', 'variable_expense'), 'expense', 'paid', 'Mercado', 20, '2026-12-09', '2026-12-09', '2026-12-09', FALSE, NULL),
  (t_id(201), 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000f7', 'ac000000-0000-0000-0000-0000000000f7', t_cat('c0000000-0000-0000-0000-0000000000f7', 'variable_expense'), 'income', 'paid', 'Devolução', 20, '2026-12-09', '2026-12-09', '2026-12-09', TRUE, t_id(200));
DELETE FROM companies WHERE id = 'c0000000-0000-0000-0000-0000000000f7';
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE id IN (t_id(200), t_id(201))), 'excluir o perfil leva despesa e estorno');

-- Outro titular não enxerga nem vincula
SELECT set_config('test.uid', 'bbbbbbbb-0000-0000-0000-000000000000', false);
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE is_reversal), 'outro titular não vê os estornos');
RESET ROLE;

SELECT 'TODOS OK' AS resultado;
