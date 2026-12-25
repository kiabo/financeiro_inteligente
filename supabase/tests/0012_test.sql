-- Verificações da 0012 (rodar depois de 0001–0009, 0010_seed, 0010, 0011 e 0012). Qualquer falha interrompe com "FALHA".
CREATE OR REPLACE FUNCTION public.t_check(ok BOOLEAN, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHA: %', what; END IF; RAISE NOTICE 'ok %', what; END $$;
CREATE OR REPLACE FUNCTION public.t_refused(q TEXT, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'ok % (%)', what, SQLERRM; RETURN; END;
  RAISE EXCEPTION 'FALHA: aceitou %', what;
END $$;
GRANT EXECUTE ON FUNCTION public.t_check, public.t_refused TO authenticated, service_role, anon;

-- cenário: uma conexão Asaas, um extrato por API e sete linhas pendentes na conta 1 do titular A
INSERT INTO integration_connections (id, tenant_id, provider, label, company_id, account_id, webhook_secret_id) VALUES
  ('e1000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'asaas', 'Asaas teste', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', repeat('a', 32));
INSERT INTO bank_statement_imports (id, tenant_id, company_id, account_id, file_name, file_format, file_sha256, total_lines, source_opening_balance) VALUES
  ('b0000000-0000-0000-0000-000000000012', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'Asaas', 'api', repeat('c', 64), 7, 12.34);
INSERT INTO reconciliation_items (id, tenant_id, import_id, account_id, line_index, line_date, amount, match_status, line_key, counterparty_name, source_type, payment_ref)
SELECT ('22000000-0000-0000-0000-00000000000' || n)::uuid, 'aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000012',
       'ac000000-0000-0000-0000-00000000000a', n, '2026-12-05', -30, 'unmatched', 'asaas:ftn_' || n, 'Favorecido', 'PAYMENT_FEE', 'pay_1'
  FROM generate_series(1, 7) n;
INSERT INTO import_runs (id, tenant_id, connection_id, provider, company_id, account_id, period_start, period_end, kind, import_id) VALUES
  ('f0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'e1000000-0000-0000-0000-000000000001', 'asaas', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', '2026-12-01', '2026-12-31', 'statement', 'b0000000-0000-0000-0000-000000000012');

SELECT t_refused($q$UPDATE import_runs SET kind = 'outro'$q$, 'tipo de execução desconhecido');
SELECT t_refused($q$UPDATE bank_statement_imports SET file_format = 'xlsx' WHERE id = 'b0000000-0000-0000-0000-000000000012'$q$, 'formato de extrato desconhecido');
SELECT t_refused($q$UPDATE reconciliation_items SET counterparty_name = repeat('x', 161) WHERE id = '22000000-0000-0000-0000-000000000001'$q$, 'favorecido longo demais');
SELECT t_refused($q$INSERT INTO import_runs (tenant_id, connection_id, provider, company_id, account_id, period_start, period_end, status, kind, import_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'e1000000-0000-0000-0000-000000000001', 'asaas', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000b', '2026-12-01', '2026-12-31', 'completed', 'statement', 'b0000000-0000-0000-0000-000000000012')$q$, 'extrato de outra conta na execução');

SET ROLE authenticated;
SELECT set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);
SELECT t_check((SELECT kind = 'statement' AND import_id IS NOT NULL FROM import_runs), 'titular lê o tipo e o extrato da execução');
SELECT t_refused($q$SELECT cursor FROM import_runs$q$, 'leitura do cursor continua fechada');
SELECT t_check((SELECT count(*) = 7 FROM reconciliation_items WHERE counterparty_name = 'Favorecido' AND source_type IS NOT NULL AND payment_ref IS NOT NULL), 'titular lê favorecido, tipo e cobrança');

-- decisão sem os campos novos: como antes
SELECT resolve_statement_line('22000000-0000-0000-0000-000000000001', '{"resolution":"apply","create":[{"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","transaction_type":"expense","status":"paid","description":"Sem chave","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05"}]}');
SELECT t_check((SELECT external_source IS NULL AND external_ref IS NULL AND external_role IS NULL FROM transactions WHERE description = 'Sem chave'), 'sem chave externa quando não informada');

-- com a chave da cobrança
SELECT resolve_statement_line('22000000-0000-0000-0000-000000000002', '{"resolution":"apply","create":[{"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","transaction_type":"expense","status":"paid","description":"Taxa com chave","counterparty_name":"Favorecido","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05","external_source":"asaas","external_ref":"pay_1","external_role":"fee"}]}');
SELECT t_check((SELECT external_source = 'asaas' AND external_ref = 'pay_1' AND external_role = 'fee' FROM transactions WHERE description = 'Taxa com chave'), 'chave externa gravada');

SELECT t_refused($q$SELECT resolve_statement_line('22000000-0000-0000-0000-000000000003', '{"resolution":"apply","create":[{"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","transaction_type":"expense","status":"paid","description":"Repetida","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05","external_source":"asaas","external_ref":"pay_1","external_role":"fee"}]}')$q$, 'mesma chave externa duas vezes');
SELECT t_check((SELECT resolution = 'pending' FROM reconciliation_items WHERE id = '22000000-0000-0000-0000-000000000003'), 'a linha recusada continua pendente');
SELECT t_refused($q$SELECT resolve_statement_line('22000000-0000-0000-0000-000000000003', '{"resolution":"apply","create":[{"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","transaction_type":"expense","status":"paid","description":"Incompleta","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05","external_source":"asaas"}]}')$q$, 'chave externa incompleta');
SELECT t_refused($q$SELECT resolve_statement_line('22000000-0000-0000-0000-000000000003', '{"resolution":"apply","create":[{"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","transaction_type":"expense","status":"paid","description":"Papel","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05","external_source":"asaas","external_ref":"pay_2","external_role":"outro"}]}')$q$, 'papel desconhecido');
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE description IN ('Repetida', 'Incompleta', 'Papel')), 'recusa não deixa lançamento');

-- isolamento entre titulares
SELECT set_config('test.uid', 'bbbbbbbb-0000-0000-0000-000000000000', false);
SELECT t_check((SELECT count(*) = 0 FROM import_runs) AND (SELECT count(*) = 0 FROM reconciliation_items), 'outro titular não vê execuções nem linhas');
SELECT t_refused($q$SELECT resolve_statement_line('22000000-0000-0000-0000-000000000003', '{"resolution":"ignore"}')$q$, 'outro titular resolver a linha');

RESET ROLE;
SET ROLE anon;
SELECT t_refused($q$SELECT resolve_statement_line('22000000-0000-0000-0000-000000000003', '{"resolution":"ignore"}')$q$, 'visitante sem login resolver a linha');
RESET ROLE;

-- o servidor (service role) resolve linhas e grava a chave
SET ROLE service_role;
SELECT set_config('test.uid', '', false);
SELECT resolve_statement_line('22000000-0000-0000-0000-000000000004', '{"resolution":"apply","operation_type":"fee","create":[{"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","transaction_type":"expense","status":"paid","description":"Pelo servidor","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05","external_source":"asaas","external_ref":"pay_3","external_role":"fee"}]}');
SELECT t_check((SELECT resolution = 'created' AND operation_type = 'fee' FROM reconciliation_items WHERE id = '22000000-0000-0000-0000-000000000004'), 'servidor resolve a linha');
SELECT t_check((SELECT count(*) = 1 FROM statement_line_links WHERE item_id = '22000000-0000-0000-0000-000000000004' AND origin = 'created'), 'com a ligação gravada');
-- ligar e ajustar o valor de um lançamento que já existia
INSERT INTO transactions (id, tenant_id, company_id, account_id, transaction_type, status, description, amount, competence_date, due_date, external_source, external_ref, external_role) VALUES
  ('32000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'expense', 'pending', 'Taxa prevista', 29, '2026-12-01', '2026-12-20', 'asaas', 'pay_4', 'fee');
SELECT resolve_statement_line('22000000-0000-0000-0000-000000000005', '{"resolution":"apply","link":[{"transaction_id":"32000000-0000-0000-0000-000000000001","settle":true,"amount":30}]}');
SELECT t_check((SELECT status = 'paid' AND payment_date = '2026-12-05' AND amount = 30 FROM transactions WHERE id = '32000000-0000-0000-0000-000000000001'), 'servidor liga, dá baixa e ajusta o valor');
RESET ROLE;

-- excluir o extrato solta a execução; excluir a empresa com execução de extrato funciona
DELETE FROM bank_statement_imports WHERE id = 'b0000000-0000-0000-0000-000000000012';
SELECT t_check((SELECT import_id IS NULL FROM import_runs), 'excluir o extrato mantém a execução, sem o vínculo');

INSERT INTO companies (id, tenant_id, legal_name, cnpj, analytical_token) VALUES ('c0000000-0000-0000-0000-0000000000e2', 'aaaaaaaa-0000-0000-0000-000000000000', 'Descartável', '11444777000161', 'x');
INSERT INTO financial_accounts (id, tenant_id, company_id, name, account_type, analytical_token) VALUES ('ac000000-0000-0000-0000-0000000000e2', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000e2', 'Conta', 'checking', 'x');
INSERT INTO integration_connections (id, tenant_id, provider, label, company_id, account_id, webhook_secret_id) VALUES
  ('e1000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'asaas', 'Outra', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', repeat('b', 32));
INSERT INTO bank_statement_imports (id, tenant_id, company_id, account_id, file_name, file_format, file_sha256) VALUES
  ('b0000000-0000-0000-0000-0000000000e2', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000e2', 'ac000000-0000-0000-0000-0000000000e2', 'Asaas', 'api', repeat('d', 64));
INSERT INTO import_runs (tenant_id, connection_id, provider, company_id, account_id, period_start, period_end, status, kind, import_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'e1000000-0000-0000-0000-000000000002', 'asaas', 'c0000000-0000-0000-0000-0000000000e2', 'ac000000-0000-0000-0000-0000000000e2', '2026-12-01', '2026-12-31', 'completed', 'statement', 'b0000000-0000-0000-0000-0000000000e2');
DELETE FROM companies WHERE id = 'c0000000-0000-0000-0000-0000000000e2';
SELECT t_check((SELECT count(*) = 0 FROM import_runs WHERE company_id = 'c0000000-0000-0000-0000-0000000000e2'), 'excluir a empresa leva a execução junto');

-- excluir só a conta que tem execução de extrato também funciona
INSERT INTO companies (id, tenant_id, legal_name, cnpj, analytical_token) VALUES ('c0000000-0000-0000-0000-0000000000e3', 'aaaaaaaa-0000-0000-0000-000000000000', 'Descartável 2', '19131243000197', 'x');
INSERT INTO financial_accounts (id, tenant_id, company_id, name, account_type, analytical_token) VALUES ('ac000000-0000-0000-0000-0000000000e3', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000e3', 'Conta', 'checking', 'x');
INSERT INTO bank_statement_imports (id, tenant_id, company_id, account_id, file_name, file_format, file_sha256) VALUES
  ('b0000000-0000-0000-0000-0000000000e3', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-0000000000e3', 'ac000000-0000-0000-0000-0000000000e3', 'Asaas', 'api', repeat('e', 64));
INSERT INTO import_runs (tenant_id, connection_id, provider, company_id, account_id, period_start, period_end, status, kind, import_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'e1000000-0000-0000-0000-000000000002', 'asaas', 'c0000000-0000-0000-0000-0000000000e3', 'ac000000-0000-0000-0000-0000000000e3', '2026-12-01', '2026-12-31', 'completed', 'statement', 'b0000000-0000-0000-0000-0000000000e3');
DELETE FROM financial_accounts WHERE id = 'ac000000-0000-0000-0000-0000000000e3';
SELECT t_check((SELECT count(*) = 0 FROM import_runs WHERE company_id = 'c0000000-0000-0000-0000-0000000000e3'), 'excluir a conta leva a execução junto');
