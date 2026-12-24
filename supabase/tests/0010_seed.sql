-- Dois titulares fictícios com uma conciliação já feita (rodar DEPOIS da 0009 e ANTES da 0010).
INSERT INTO public.invited_users (email) VALUES ('a@teste.local'), ('b@teste.local');
INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a@teste.local'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'b@teste.local');

SELECT set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);
INSERT INTO public.companies (id, tenant_id, legal_name, cnpj, analytical_token) VALUES
  ('c0000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'Teste A', '11222333000181', 'EMP_01');
INSERT INTO public.financial_accounts (id, tenant_id, company_id, name, institution_name, account_type, analytical_token) VALUES
  ('ac000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'Conta 1', 'Banco', 'checking', 'CTA_01'),
  ('ac000000-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'Conta 2', 'Banco', 'checking', 'CTA_02');
INSERT INTO public.transactions (id, tenant_id, company_id, account_id, transaction_type, status, description, amount, competence_date, due_date, payment_date) VALUES
  ('10000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'expense', 'paid', 'Já conciliado', 10, '2026-12-01', '2026-12-01', '2026-12-01'),
  ('10000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'income', 'pending', 'A receber', 50, '2026-12-01', '2027-01-30', NULL);
INSERT INTO public.bank_statement_imports (id, tenant_id, company_id, account_id, file_name, file_format, file_sha256, total_lines) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'a.ofx', 'ofx', repeat('a', 64), 5);
INSERT INTO public.reconciliation_items (id, tenant_id, import_id, account_id, line_index, line_date, amount, match_status, matched_transaction_id, resolved_transaction_id, resolution)
VALUES ('20000000-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-00000000000a', 0, '2026-12-01', -10, 'exact_match', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'confirmed');
INSERT INTO public.reconciliation_items (id, tenant_id, import_id, account_id, line_index, line_date, amount, match_status)
SELECT ('20000000-0000-0000-0000-00000000000' || n)::uuid, 'aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-00000000000a', n, '2026-12-05', CASE WHEN n = 1 THEN 50 ELSE -30 END, 'unmatched'
FROM generate_series(1, 4) n;
