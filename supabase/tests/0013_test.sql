-- Verificações da 0013. Rodar depois de 0001–0009, 0010_seed, 0010, 0011, 0011_test (cria o Pessoal
-- ANTES da 0013), 0012 e 0013 (duas vezes). Qualquer falha interrompe com "FALHA".
CREATE OR REPLACE FUNCTION public.t_check(ok BOOLEAN, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHA: %', what; END IF; RAISE NOTICE 'ok %', what; END $$;
GRANT EXECUTE ON FUNCTION public.t_check TO authenticated;

CREATE OR REPLACE VIEW public.t_meals WITH (security_invoker = true) AS
SELECT c.id AS company_id, c.kind, c.legal_name,
       (SELECT count(*) FROM categories k WHERE k.company_id = c.id AND k.name = 'Refeições e Alimentação') AS total,
       (SELECT count(*) FROM categories k
          JOIN categories p ON p.id = k.parent_id AND p.code = '4.0' AND p.company_id = c.id
         WHERE k.company_id = c.id AND k.code = '4.4' AND k.name = 'Refeições e Alimentação'
           AND k.group_type = 'fixed_expense' AND k.direction = 'outflow' AND k.is_system AND k.is_active) AS correct
  FROM companies c;
GRANT SELECT ON public.t_meals TO authenticated;

SELECT t_check((SELECT count(*) >= 1 AND bool_and(total = 1 AND correct = 1) FROM t_meals WHERE kind = 'business'),
  'cada empresa existente tem exatamente uma 4.4, em Despesas Fixas');
SELECT t_check((SELECT count(*) >= 1 AND bool_and(total = 0) FROM t_meals WHERE kind = 'personal'),
  'o Pessoal criado antes não recebe a 4.4');

-- um titular novo, sem nada cadastrado
INSERT INTO public.invited_users (email) VALUES ('c@teste.local');
INSERT INTO auth.users (id, email) VALUES ('cccccccc-0000-0000-0000-000000000000', 'c@teste.local');

SET ROLE authenticated;
SELECT set_config('test.uid', 'cccccccc-0000-0000-0000-000000000000', false);
INSERT INTO companies (tenant_id, legal_name, cnpj, analytical_token)
  VALUES ('cccccccc-0000-0000-0000-000000000000', 'Nova depois da 0013', '33000167000101', 'x');
SELECT t_check((SELECT total = 1 AND correct = 1 FROM t_meals WHERE legal_name = 'Nova depois da 0013'), 'empresa nova nasce com a 4.4');
INSERT INTO companies (tenant_id, kind, legal_name, cpf, analytical_token)
  VALUES ('cccccccc-0000-0000-0000-000000000000', 'personal', 'Outro Titular', '11144477735', 'x');
SELECT t_check((SELECT total = 0 FROM t_meals WHERE legal_name = 'Outro Titular'), 'Pessoal novo não recebe a 4.4');
SELECT t_check((SELECT bool_and(company_id IN (SELECT id FROM companies)) FROM categories), 'titular só vê as próprias categorias');
RESET ROLE;
