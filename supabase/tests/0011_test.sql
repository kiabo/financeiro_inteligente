-- Verificações da 0011 (rodar depois de 0001–0009, 0010_seed, 0010 e 0011). Qualquer falha interrompe com "FALHA".
CREATE OR REPLACE FUNCTION public.t_check(ok BOOLEAN, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHA: %', what; END IF; RAISE NOTICE 'ok %', what; END $$;
CREATE OR REPLACE FUNCTION public.t_refused(q TEXT, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'ok % (%)', what, SQLERRM; RETURN; END;
  RAISE EXCEPTION 'FALHA: aceitou %', what;
END $$;
GRANT EXECUTE ON FUNCTION public.t_check, public.t_refused TO authenticated;

SELECT t_check((SELECT count(*) = 1 FROM categories WHERE code = '7.4'), 'empresa existente ganhou a 7.4, uma única vez');
SELECT t_check((SELECT bool_and(kind = 'business') FROM companies), 'cadastros antigos são empresas');

SET ROLE authenticated;
SELECT set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);

-- perfil pessoal
INSERT INTO companies (id, tenant_id, kind, legal_name, cpf, analytical_token) VALUES
  ('c0000000-0000-0000-0000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000000', 'personal', 'Titular Teste', '52998224725', 'x');
SELECT t_check((SELECT analytical_token = 'PES_01' FROM companies WHERE kind = 'personal'), 'perfil recebe PES_01');
SELECT t_check((SELECT sensitive_identifier = '52998224725' AND real_label = 'Titular Teste' FROM anonymization_vault WHERE analytical_token = 'PES_01'), 'CPF e nome no cofre');
SELECT t_check((SELECT count(*) = 22 FROM categories WHERE company_id = 'c0000000-0000-0000-0000-0000000000f1'), 'plano pessoal semeado');
SELECT t_check((SELECT count(*) = 0 FROM categories WHERE company_id = 'c0000000-0000-0000-0000-0000000000f1' AND code IN ('1.1','3.1') AND name LIKE 'Venda%'), 'sem categorias de empresa');
INSERT INTO companies (tenant_id, legal_name, cnpj, analytical_token) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Nova', '19131243000197', 'x');
SELECT t_check((SELECT analytical_token = 'EMP_02' FROM companies WHERE legal_name = 'Nova'), 'o perfil não consumiu numeração de empresa');
SELECT t_check((SELECT count(*) = 2 FROM categories WHERE code = '7.4' AND name = 'Aporte e Empréstimo do Titular'), 'empresa nova nasce com a 7.4');

SELECT t_refused($q$INSERT INTO companies (tenant_id, kind, legal_name, cpf, analytical_token) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'personal', 'Outro', '11144477735', 'x')$q$, 'segundo perfil pessoal');
SELECT t_refused($q$INSERT INTO companies (tenant_id, legal_name, analytical_token) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Sem documento', 'x')$q$, 'empresa sem CNPJ');
SELECT t_refused($q$UPDATE companies SET cpf = '123' WHERE kind = 'personal'$q$, 'CPF com tamanho errado');
SELECT t_refused($q$UPDATE companies SET cnpj = '11444777000161' WHERE kind = 'personal'$q$, 'perfil pessoal com CNPJ');
SELECT t_refused($q$UPDATE companies SET kind = 'business', cnpj = '11444777000161', cpf = NULL WHERE kind = 'personal'$q$, 'mudar o tipo');

INSERT INTO financial_accounts (id, tenant_id, company_id, name, account_type, analytical_token) VALUES
  ('ac000000-0000-0000-0000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000f1', 'Minha conta', 'checking', 'x');

SELECT t_refused($q$INSERT INTO transactions (tenant_id, company_id, account_id, destination_account_id, transaction_type, status, description, amount, competence_date, due_date, payment_date) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-0000000000f1', 'transfer', 'paid', 'Entre lados', 10, '2026-12-01', '2026-12-01', '2026-12-01')$q$, 'transferência entre empresa e pessoal');

-- pró-labore: duas pontas de banco
INSERT INTO transactions (id, tenant_id, company_id, account_id, transaction_type, status, description, amount, competence_date, due_date, payment_date, cross_movement_id, cross_kind) VALUES
  ('30000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'expense', 'paid', 'Pró-labore', 1000, '2026-12-05', '2026-12-05', '2026-12-05', 'e0000000-0000-0000-0000-000000000001', 'prolabore'),
  ('30000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000f1', 'ac000000-0000-0000-0000-0000000000f1', 'income', 'paid', 'Pró-labore', 1000, '2026-12-05', '2026-12-05', '2026-12-06', 'e0000000-0000-0000-0000-000000000001', 'prolabore');
UPDATE transactions SET amount = 1200, competence_date = '2026-12-01' WHERE id = '30000000-0000-0000-0000-000000000001';
SELECT t_check((SELECT amount = 1200 AND competence_date = '2026-12-01' AND payment_date = '2026-12-06' FROM transactions WHERE id = '30000000-0000-0000-0000-000000000002'), 'correção vale nos dois lados sem mexer na data do outro banco');
UPDATE transactions SET payment_date = '2026-12-07' WHERE id = '30000000-0000-0000-0000-000000000002';
SELECT t_check((SELECT payment_date = '2026-12-05' FROM transactions WHERE id = '30000000-0000-0000-0000-000000000001'), 'data de pagamento não passa de um banco para o outro');
UPDATE transactions SET status = 'pending', payment_date = NULL WHERE id = '30000000-0000-0000-0000-000000000002';
SELECT t_check((SELECT status <> 'paid' AND payment_date IS NULL FROM transactions WHERE id = '30000000-0000-0000-0000-000000000001'), 'reabrir um lado reabre o outro');
DELETE FROM transactions WHERE id = '30000000-0000-0000-0000-000000000002';
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE cross_movement_id = 'e0000000-0000-0000-0000-000000000001'), 'excluir um lado exclui o outro');

-- empresa paga conta pessoal, declarada pela linha do extrato: uma ponta no banco e duas fora do extrato
SELECT resolve_statement_line('20000000-0000-0000-0000-000000000003', '{"resolution":"apply","create":[
 {"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","transaction_type":"expense","status":"paid","description":"Conta pessoal paga","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05","cross_movement_id":"e0000000-0000-0000-0000-000000000002","cross_kind":"company_paid_personal"},
 {"company_id":"c0000000-0000-0000-0000-0000000000f1","account_id":"ac000000-0000-0000-0000-0000000000f1","transaction_type":"income","status":"paid","description":"Pró-labore","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05","cross_movement_id":"e0000000-0000-0000-0000-000000000002","cross_kind":"company_paid_personal","off_statement":true},
 {"company_id":"c0000000-0000-0000-0000-0000000000f1","account_id":"ac000000-0000-0000-0000-0000000000f1","transaction_type":"expense","status":"paid","description":"Luz","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05","cross_movement_id":"e0000000-0000-0000-0000-000000000002","cross_kind":"company_paid_personal","off_statement":true}]}');
SELECT t_check((SELECT count(*) = 3 AND count(*) FILTER (WHERE off_statement) = 2 FROM transactions WHERE cross_movement_id = 'e0000000-0000-0000-0000-000000000002'), 'linha do extrato grava as três pontas');
UPDATE transactions SET payment_date = '2026-12-08' WHERE cross_movement_id = 'e0000000-0000-0000-0000-000000000002' AND NOT off_statement;
SELECT t_check((SELECT count(*) = 3 FROM transactions WHERE cross_movement_id = 'e0000000-0000-0000-0000-000000000002' AND payment_date = '2026-12-08'), 'pontas fora do extrato acompanham a data do banco');
DELETE FROM transactions WHERE cross_movement_id = 'e0000000-0000-0000-0000-000000000002' AND transaction_type = 'income';
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE cross_movement_id = 'e0000000-0000-0000-0000-000000000002'), 'excluir uma das três exclui todas');
SELECT t_check((SELECT resolution = 'pending' FROM reconciliation_items WHERE id = '20000000-0000-0000-0000-000000000003'), 'a linha do extrato volta para a fila');

-- isolamento entre titulares
SELECT set_config('test.uid', 'bbbbbbbb-0000-0000-0000-000000000000', false);
SELECT t_check((SELECT count(*) = 0 FROM companies), 'outro titular não vê o perfil');
INSERT INTO companies (tenant_id, kind, legal_name, cpf, analytical_token) VALUES ('bbbbbbbb-0000-0000-0000-000000000000', 'personal', 'Titular B', '11144477735', 'x');
SELECT t_check((SELECT analytical_token = 'PES_01' FROM companies), 'cada login tem o seu PES_01');

-- excluir o perfil leva os lançamentos dele e o outro lado dos movimentos ligados
SELECT set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);
INSERT INTO transactions (tenant_id, company_id, account_id, transaction_type, status, description, amount, competence_date, due_date, payment_date, cross_movement_id, cross_kind) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'expense', 'paid', 'Pró-labore', 700, '2026-12-05', '2026-12-05', '2026-12-05', 'e0000000-0000-0000-0000-000000000003', 'prolabore'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000f1', 'ac000000-0000-0000-0000-0000000000f1', 'income', 'paid', 'Pró-labore', 700, '2026-12-05', '2026-12-05', '2026-12-05', 'e0000000-0000-0000-0000-000000000003', 'prolabore');
DELETE FROM companies WHERE id = 'c0000000-0000-0000-0000-0000000000f1';
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE cross_movement_id = 'e0000000-0000-0000-0000-000000000003'), 'excluir o perfil não deixa lado sobrando na empresa');
SELECT t_check((SELECT count(*) = 1 FROM companies WHERE id = 'c0000000-0000-0000-0000-00000000000a'), 'a empresa continua');
INSERT INTO companies (tenant_id, kind, legal_name, cpf, analytical_token) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'personal', 'Titular Teste', '52998224725', 'x');
SELECT t_check((SELECT analytical_token = 'PES_01' FROM companies WHERE kind = 'personal'), 'perfil excluído pode ser criado de novo');

-- excluir uma empresa não deixa lado sobrando no Pessoal
INSERT INTO financial_accounts (id, tenant_id, company_id, name, account_type, analytical_token)
SELECT 'ac000000-0000-0000-0000-0000000000f2', tenant_id, id, 'Minha conta', 'checking', 'x' FROM companies WHERE kind = 'personal';
INSERT INTO companies (id, tenant_id, legal_name, cnpj, analytical_token) VALUES ('c0000000-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-000000000000', 'Descartável', '11444777000161', 'x');
INSERT INTO financial_accounts (id, tenant_id, company_id, name, account_type, analytical_token) VALUES ('ac000000-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000e1', 'Conta', 'checking', 'x');
INSERT INTO transactions (tenant_id, company_id, account_id, transaction_type, status, description, amount, competence_date, due_date, payment_date, cross_movement_id, cross_kind)
SELECT 'aaaaaaaa-0000-0000-0000-000000000000', c, a, t::transaction_type, 'paid', 'Pró-labore', 9, '2026-12-05', '2026-12-05', '2026-12-05', 'e0000000-0000-0000-0000-000000000004', 'prolabore'
  FROM (VALUES
    ('c0000000-0000-0000-0000-0000000000e1'::uuid, 'ac000000-0000-0000-0000-0000000000e1'::uuid, 'expense'),
    ((SELECT id FROM companies WHERE kind = 'personal'), 'ac000000-0000-0000-0000-0000000000f2'::uuid, 'income')) AS v(c, a, t);
DELETE FROM companies WHERE id = 'c0000000-0000-0000-0000-0000000000e1';
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE cross_movement_id = 'e0000000-0000-0000-0000-000000000004'), 'excluir a empresa não deixa lado sobrando no Pessoal');
RESET ROLE;
