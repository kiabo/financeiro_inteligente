-- Verificações da 0014. Rodar num Postgres DESCARTÁVEL, depois de supabase_stub.sql, 0001–0013 e 0014 (duas vezes).
-- Qualquer falha interrompe com "FALHA".
CREATE OR REPLACE FUNCTION public.t_check(ok BOOLEAN, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHA: %', what; END IF; RAISE NOTICE 'ok %', what; END $$;
GRANT EXECUTE ON FUNCTION public.t_check TO anon, authenticated, service_role;

-- Executa o comando e exige que ele seja recusado
CREATE OR REPLACE FUNCTION public.t_refused(cmd TEXT, what TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE cmd;
  EXCEPTION WHEN insufficient_privilege OR check_violation OR unique_violation THEN
    RAISE NOTICE 'ok %', what; RETURN;
  END;
  RAISE EXCEPTION 'FALHA: %', what;
END $$;
GRANT EXECUTE ON FUNCTION public.t_refused TO anon, authenticated, service_role;

SELECT t_check((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'public.app_branding'::regclass),
  'RLS e FORCE RLS ligados');
SELECT t_check((SELECT count(*) = 0 FROM pg_policies WHERE tablename = 'app_branding'), 'nenhuma política na tabela');
SELECT t_check((SELECT public = FALSE AND file_size_limit = 524288 FROM storage.buckets WHERE id = 'branding'), 'bucket privado de 512 KB');
SELECT t_check((SELECT count(*) = 0 FROM pg_policies WHERE schemaname = 'storage' AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%branding%'),
  'nenhuma política do Storage cita o bucket');
SELECT t_check('branding.updated' = ANY (enum_range(NULL::public.audit_action)::text[]), 'auditoria branding.updated existe');

SET ROLE anon;
SELECT t_refused('SELECT * FROM public.app_branding', 'anon não lê');
SELECT t_refused($q$INSERT INTO public.app_branding (app_name, short_name) VALUES ('Invasor', 'x')$q$, 'anon não grava');
RESET ROLE;
SET ROLE authenticated;
SELECT t_refused('SELECT * FROM public.app_branding', 'authenticated não lê');
SELECT t_refused($q$UPDATE public.app_branding SET app_name = 'Invasor'$q$, 'authenticated não altera');
SELECT t_refused('DELETE FROM public.app_branding', 'authenticated não apaga');
RESET ROLE;

SET ROLE service_role;
INSERT INTO public.app_branding (app_name, short_name) VALUES ('Nome Teste', 'Teste');
SELECT t_check((SELECT count(*) = 1 AND bool_and(assets_version = 1) FROM public.app_branding), 'o servidor grava e lê');
SELECT t_refused($q$INSERT INTO public.app_branding (app_name, short_name) VALUES ('Outra', 'x')$q$, 'só existe uma linha');
SELECT t_refused($q$INSERT INTO public.app_branding (id, app_name, short_name) VALUES (FALSE, 'Outra', 'x')$q$, 'a chave não aceita FALSE');
SELECT t_refused($q$UPDATE public.app_branding SET app_name = 'a'$q$, 'nome com 1 caractere é recusado');
SELECT t_refused($q$UPDATE public.app_branding SET short_name = 'treze letras!'$q$, 'nome curto com 13 caracteres é recusado');
DELETE FROM public.app_branding;
RESET ROLE;
