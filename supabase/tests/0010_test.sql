-- Verificações da 0010 (rodar depois do seed e da 0010). Qualquer falha interrompe com "FALHA".
CREATE FUNCTION public.t_check(ok BOOLEAN, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHA: %', what; END IF; RAISE NOTICE 'ok %', what; END $$;
CREATE FUNCTION public.t_refused(q TEXT, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'ok % (%)', what, SQLERRM; RETURN; END;
  RAISE EXCEPTION 'FALHA: aceitou %', what;
END $$;
GRANT EXECUTE ON FUNCTION public.t_check, public.t_refused TO authenticated;

SELECT t_check((SELECT count(*) FROM statement_line_links) = 1, 'conciliação antiga virou ligação, uma única vez');
SELECT t_check((SELECT count(*) FROM categories WHERE code = '7.3') = 1, 'categoria 7.3 na empresa existente');
INSERT INTO companies (tenant_id, legal_name, cnpj, analytical_token) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Nova', '19131243000197', 'EMP_02');
SELECT t_check((SELECT count(*) FROM categories WHERE code = '7.3') = 2, 'empresa nova nasce com a 7.3');

SET ROLE authenticated;
SELECT set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);

-- ligar e dar baixa
SELECT resolve_statement_line('20000000-0000-0000-0000-000000000001', '{"resolution":"apply","operation_type":"charge_receipt","link":[{"transaction_id":"10000000-0000-0000-0000-000000000002","settle":true}]}');
SELECT t_check((SELECT status = 'paid' AND payment_date = '2026-12-05' FROM transactions WHERE id = '10000000-0000-0000-0000-000000000002'), 'ligar dá baixa na data do extrato');
SELECT t_check((SELECT resolution = 'confirmed' FROM reconciliation_items WHERE id = '20000000-0000-0000-0000-000000000001'), 'linha confirmada');
SELECT t_refused($q$SELECT resolve_statement_line('20000000-0000-0000-0000-000000000001', '{"resolution":"ignore"}')$q$, 'resolver a mesma linha duas vezes');

-- transferência
SELECT resolve_statement_line('20000000-0000-0000-0000-000000000002', '{"resolution":"apply","operation_type":"transfer","create":[{"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","destination_account_id":"ac000000-0000-0000-0000-00000000000b","transaction_type":"transfer","status":"paid","description":"Para conta 2","amount":30,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05"}]}');
SELECT t_check((SELECT count(*) = 1 FROM transactions WHERE transaction_type = 'transfer'), 'uma transferência');
SELECT t_check((SELECT resolution = 'created' FROM reconciliation_items WHERE id = '20000000-0000-0000-0000-000000000002'), 'linha marcada como criada');

-- tudo ou nada: segundo lançamento inválido desfaz o primeiro
SELECT t_refused($q$SELECT resolve_statement_line('20000000-0000-0000-0000-000000000003', '{"resolution":"apply","create":[{"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","transaction_type":"expense","status":"paid","description":"Parte boa","amount":20,"competence_date":"2026-12-05","due_date":"2026-12-05","payment_date":"2026-12-05"},{"company_id":"c0000000-0000-0000-0000-00000000000a","account_id":"ac000000-0000-0000-0000-00000000000a","transaction_type":"expense","status":"paid","description":"x","amount":10,"competence_date":"2026-12-05","due_date":"2026-12-05"}]}')$q$, 'lançamento inválido');
SELECT t_check((SELECT count(*) = 0 FROM transactions WHERE description = 'Parte boa'), 'nada ficou pela metade');
SELECT t_refused($q$SELECT resolve_statement_line('20000000-0000-0000-0000-000000000003', '{"resolution":"apply"}')$q$, 'aplicar sem nenhum lançamento');
SELECT t_refused($q$SELECT resolve_statement_line('20000000-0000-0000-0000-000000000003', '{"resolution":"apply","link":[{"transaction_id":"10000000-0000-0000-0000-000000000002"}]}')$q$, 'ligar lançamento já coberto na conta');

-- excluir lançamento conciliado devolve a linha à fila
DELETE FROM transactions WHERE id = '10000000-0000-0000-0000-000000000001';
SELECT t_check((SELECT resolution = 'pending' FROM reconciliation_items WHERE id = '20000000-0000-0000-0000-000000000000'), 'excluir lançamento reabre a linha');

-- tela antiga continua criando a ligação
INSERT INTO transactions (id, tenant_id, company_id, account_id, transaction_type, status, description, amount, competence_date, due_date, payment_date)
VALUES ('10000000-0000-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000a', 'expense', 'paid', 'Tela antiga', 30, '2026-12-05', '2026-12-05', '2026-12-05');
UPDATE reconciliation_items SET resolution = 'created', resolved_transaction_id = '10000000-0000-0000-0000-000000000009', resolved_at = now() WHERE id = '20000000-0000-0000-0000-000000000004';
SELECT t_check((SELECT count(*) = 1 FROM statement_line_links WHERE item_id = '20000000-0000-0000-0000-000000000004'), 'tela antiga gera ligação');

-- isolamento entre titulares
SELECT set_config('test.uid', 'bbbbbbbb-0000-0000-0000-000000000000', false);
SELECT t_check((SELECT count(*) = 0 FROM statement_line_links), 'outro titular não vê ligações');
SELECT t_check((SELECT count(*) = 0 FROM statement_rules), 'outro titular não vê regras');
SELECT t_refused($q$SELECT resolve_statement_line('20000000-0000-0000-0000-000000000003', '{"resolution":"ignore"}')$q$, 'outro titular resolver a linha');
SELECT t_refused($q$INSERT INTO statement_rules (tenant_id, direction, match_text, operation_type, other_account_id) VALUES ('bbbbbbbb-0000-0000-0000-000000000000', 'out', 'abc', 'transfer', 'ac000000-0000-0000-0000-00000000000b')$q$, 'regra apontando conta alheia');

-- apagar a importação inteira continua funcionando
SELECT set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);
INSERT INTO statement_rules (tenant_id, direction, match_text, operation_type) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'out', 'tarifa', 'account_fee');
DELETE FROM bank_statement_imports WHERE id = 'b0000000-0000-0000-0000-000000000001';
SELECT t_check((SELECT count(*) = 0 FROM statement_line_links), 'excluir importação limpa as ligações');
RESET ROLE;
SET ROLE anon;
SELECT t_refused($q$SELECT resolve_statement_line('20000000-0000-0000-0000-000000000003', '{"resolution":"ignore"}')$q$, 'visitante sem login');
