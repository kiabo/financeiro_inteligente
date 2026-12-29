-- ============================================================================
-- 0016 — "Desfazer importação" reconhece o que a importação criou (spec 015)
-- Aplicar pelo SQL Editor do Supabase (o mesmo banco serve h-cfo e cfo), ANTES de publicar o código.
-- Idempotente: pode ser executada mais de uma vez.
-- Só acrescenta uma coluna e atualiza a função: o código em produção continua funcionando (lista vazia).
-- ============================================================================

-- Lançamentos que a importação criou fora de `resolve_statement_line` (a venda, gravada com a chave do pagamento).
ALTER TABLE public.bank_statement_imports
  ADD COLUMN IF NOT EXISTS created_transaction_ids UUID[] NOT NULL DEFAULT '{}';

-- Corpo da 0015; muda só o conjunto dos criados.
CREATE OR REPLACE FUNCTION public.undo_statement_import(p_import_id UUID, p_delete_created BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_delete  UUID[] := ARRAY[]::UUID[];
  v_created INTEGER := 0;
  v_deleted INTEGER := 0;
BEGIN
  PERFORM 1 FROM public.bank_statement_imports WHERE id = p_import_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Importação não encontrada.' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (SELECT 1 FROM public.import_runs r WHERE r.import_id = p_import_id AND r.status = 'running') THEN
    RAISE EXCEPTION 'Esta importação ainda está em andamento. Espere terminar ou cancele antes de desfazer.'
      USING ERRCODE = 'object_in_use';
  END IF;

  IF p_delete_created THEN
    WITH created AS (
      SELECT t.id, t.cross_movement_id
        FROM public.transactions t
       WHERE t.id IN (
         SELECT l.transaction_id
           FROM public.statement_line_links l
           JOIN public.reconciliation_items i ON i.id = l.item_id
          WHERE i.import_id = p_import_id AND l.origin = 'created'
         UNION
         -- Anotados pela própria importação (venda, mesmo a receber e sem linha)
         SELECT unnest(b.created_transaction_ids) FROM public.bank_statement_imports b WHERE b.id = p_import_id
       )
    ),
    -- Excluir um lado do movimento entre empresa e Pessoal exclui o outro: o grupo sai ou fica junto
    used_elsewhere AS (
      SELECT c.id
        FROM created c
        JOIN public.transactions g ON g.id = c.id OR g.cross_movement_id = c.cross_movement_id
        JOIN public.statement_line_links l ON l.transaction_id = g.id
        JOIN public.reconciliation_items i ON i.id = l.item_id
       WHERE i.import_id <> p_import_id
    )
    SELECT COALESCE(array_agg(c.id) FILTER (WHERE c.id NOT IN (SELECT id FROM used_elsewhere)), ARRAY[]::UUID[]),
           count(*)
      INTO v_delete, v_created
      FROM created c;

    DELETE FROM public.transactions WHERE id = ANY (v_delete);
    v_deleted := cardinality(v_delete);
  END IF;

  -- Linhas e ligações saem em cascata
  DELETE FROM public.bank_statement_imports WHERE id = p_import_id;

  RETURN jsonb_build_object('deleted', v_deleted, 'kept', CASE WHEN p_delete_created THEN v_created - v_deleted ELSE 0 END);
END;
$$;

REVOKE ALL ON FUNCTION public.undo_statement_import(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_statement_import(UUID, BOOLEAN) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- ROLLBACK (executar manualmente, se necessário — só depois de reverter o código):
--
-- Reaplicar a função undo_statement_import da 0015 (seção 2 daquele arquivo) e depois:
-- ALTER TABLE public.bank_statement_imports DROP COLUMN IF EXISTS created_transaction_ids;
-- ----------------------------------------------------------------------------
