# Tasks 015 — Dinheiro transferido não vira receita; desfazer reconhece o que a importação criou

- **Status:** concluído
- **Plan:** `specs/015-transferencia-e-desfazer/plan.md` (aprovado em 2026-12-29)
- **Branch:** `feat/015-transferencia-e-desfazer`
- **Aprovado em:** 2026-12-29 ("sim, escreva e execute")

Uma tarefa por vez, em ordem. Marque `[x]` ao concluir. Commit: `feat(015): descrição (T01)`.

- [x] T01 — Regra única de dinheiro transferido no aviso automático, no "Importar histórico" e no extrato do Mercado Pago, com testes.
  **Pronto quando:** transferência vira `ignored` com o motivo nos dois caminhos, venda continua receita e os testes passam. (CA1, CA2, CA3, CA8)
- [x] T02 — Migration `0016` (coluna `created_transaction_ids` e função de desfazer) e `supabase/tests/0016_test.sql`.
  **Pronto quando:** aplicada duas vezes num Postgres descartável e o teste passa: apaga o que está na lista, mantém o que já existia e o usado em outra importação. (CA4, CA5)
- [x] T03 — `recordCreated` no armazenamento e nas duas importações (Mercado Pago e Asaas), com testes.
  **Pronto quando:** os testes mostram que só o criado pela importação é anotado, inclusive a venda a receber do Asaas, e que importar de novo recria uma vez. (CA6, CA7, CA8)
- [x] T04 — Janela "Desfazer importação" passa a contar a lista (`fetchImportUndoData` e `planImportUndo`), com testes.
  **Pronto quando:** venda da lista aparece em "criados por ela", mesmo sem linha. (CA4, CA5)
- [x] T05 — `docs/architecture.md`. **Pronto quando:** descreve a regra de transferência e a lista de criados.
- [x] T06 — Aplicar a `0016` no Supabase pelo navegador (autorizado). **Pronto quando:** consulta de leitura mostra a coluna e a função nova.
- [x] T07 — Publicar `dev` → `main`. **Pronto quando:** `tsc`, testes e build passam, o deploy termina e o cfo responde.
- [x] T08 — Verificação final no cfo contra todos os critérios, com conta "ZZ Teste" apagada depois. (CA1–CA8)

## Notas de execução
- T07: PRs #57 (dev) e #58 (main).
- T08: há vendas reais do Asaas desde 27/10/2026; o teste dele usou só períodos anteriores.
