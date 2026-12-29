-- Verificações da 0016. Rodar num Postgres DESCARTÁVEL, depois de supabase_stub.sql, 0001–0009, 0010_seed, 0010–0015 e
-- 0016 (duas vezes). Qualquer falha interrompe com "FALHA".
CREATE OR REPLACE FUNCTION public.t_check(ok BOOLEAN, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHA: %', what; END IF; RAISE NOTICE 'ok %', what; END $$;
CREATE OR REPLACE FUNCTION public.t_refused(q TEXT, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'ok % (%)', what, SQLERRM; RETURN; END;
  RAISE EXCEPTION 'FALHA: aceitou %', what;
END $$;
GRANT EXECUTE ON FUNCTION public.t_check, public.t_refused TO authenticated, service_role, anon;

-- Um lançamento do titular B, que não pode ser alcançado
INSERT INTO companies (id, tenant_id, legal_name, cnpj, analytical_token) VALUES
  ('c0000000-0000-0000-0000-00000000000f', 'bbbbbbbb-0000-0000-0000-000000000000', 'Teste B', '19131243000197', 'EMP_01');
INSERT INTO financial_accounts (id, tenant_id, company_id, name, account_type, analytical_token) VALUES
  ('ac000000-0000-0000-0000-00000000000f', 'bbbbbbbb-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000f', 'Conta B', 'checking', 'CTA_01');

INSERT INTO transactions (id, tenant_id, company_id, account_id, transaction_type, status, description, amount, competence_date, due_date, payment_date)
SELECT ('16000000-0000-0000-0000-00000000000' || v.n)::uuid, 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a',
       'ac000000-0000-0000-0000-00000000000a', 'income', 'paid', v.d, 10 + v.n, '2026-12-05', '2026-12-05', '2026-12-05'
  FROM (VALUES (1, 'venda ligada'), (2, 'venda sem linha'), (3, 'taxa criada'), (4, 'já existia'), (5, 'usada em outra')) v(n, d);
INSERT INTO transactions (id, tenant_id, company_id, account_id, transaction_type, status, description, amount, competence_date, due_date) VALUES
  ('16000000-0000-0000-0000-00000000000f', 'bbbbbbbb-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000f', 'ac000000-0000-0000-0000-00000000000f', 'income', 'pending', 'de outro titular', 99, '2026-12-05', '2026-12-05');

INSERT INTO bank_statement_imports (id, tenant_id, company_id, account_id, file_name, file_format, file_sha256) VALUES
  ('b0000000-0000-0000-0000-000000000016', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'API', 'api', repeat('6', 64)),
  ('b0000000-0000-0000-0000-000000000017', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000b', 'Outra', 'api', repeat('7', 64));
SELECT t_check((SELECT created_transaction_ids = '{}' FROM bank_statement_imports WHERE id = 'b0000000-0000-0000-0000-000000000016'), 'a lista nasce vazia');
UPDATE bank_statement_imports SET created_transaction_ids = ARRAY[
  '16000000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000002', '16000000-0000-0000-0000-000000000005',
  '16000000-0000-0000-0000-00000000000f', '16000000-0000-0000-0000-00000000000e']::uuid[]
 WHERE id = 'b0000000-0000-0000-0000-000000000016';

INSERT INTO reconciliation_items (id, tenant_id, import_id, account_id, line_index, line_date, amount, match_status)
SELECT ('26000000-0000-0000-0000-00000000000' || n)::uuid, 'aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000016',
       'ac000000-0000-0000-0000-00000000000a', n, '2026-12-05', 10, 'unmatched' FROM generate_series(1, 4) n;
INSERT INTO reconciliation_items (id, tenant_id, import_id, account_id, line_index, line_date, amount, match_status) VALUES
  ('27000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000017', 'ac000000-0000-0000-0000-00000000000b', 1, '2026-12-05', 15, 'unmatched');
INSERT INTO statement_line_links (tenant_id, item_id, transaction_id, account_id, origin) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', '26000000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-00000000000a', 'linked'),
  ('aaaaaaaa-0000-0000-0000-000000000000', '26000000-0000-0000-0000-000000000003', '16000000-0000-0000-0000-000000000003', 'ac000000-0000-0000-0000-00000000000a', 'created'),
  ('aaaaaaaa-0000-0000-0000-000000000000', '26000000-0000-0000-0000-000000000004', '16000000-0000-0000-0000-000000000004', 'ac000000-0000-0000-0000-00000000000a', 'linked'),
  ('aaaaaaaa-0000-0000-0000-000000000000', '27000000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000005', 'ac000000-0000-0000-0000-00000000000b', 'linked');

SET ROLE anon;
SELECT t_refused($q$SELECT undo_statement_import('b0000000-0000-0000-0000-000000000016', true)$q$, 'visitante sem login desfazer');
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('test.uid', 'bbbbbbbb-0000-0000-0000-000000000000', false);
SELECT t_refused($q$SELECT undo_statement_import('b0000000-0000-0000-0000-000000000016', true)$q$, 'outro titular desfazer');

SELECT set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);
SELECT t_check(undo_statement_import('b0000000-0000-0000-0000-000000000016', true) = '{"deleted": 3, "kept": 1}'::jsonb, 'apaga três criados e mantém o usado em outra');
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE description IN ('venda ligada', 'venda sem linha', 'taxa criada')), 'saem a venda ligada, a sem linha e a taxa');
SELECT t_check((SELECT count(*) = 2 FROM transactions WHERE description IN ('já existia', 'usada em outra')), 'ficam o que já existia e o usado em outra');
RESET ROLE;
SELECT t_check((SELECT count(*) = 1 FROM transactions WHERE description = 'de outro titular'), 'id de outro titular na lista não é alcançado');

-- sem pedir para apagar, a lista não apaga nada
UPDATE bank_statement_imports SET created_transaction_ids = ARRAY['16000000-0000-0000-0000-000000000004']::uuid[] WHERE id = 'b0000000-0000-0000-0000-000000000017';
SET ROLE authenticated;
SELECT t_check(undo_statement_import('b0000000-0000-0000-0000-000000000017', false) = '{"deleted": 0, "kept": 0}'::jsonb, 'sem a opção nada sai');
SELECT t_check((SELECT count(*) = 1 FROM transactions WHERE description = 'já existia'), 'o lançamento continua');
RESET ROLE;
