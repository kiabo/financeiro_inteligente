# Tasks 014 — Estorno na categoria da despesa original

- **Status:** concluído
- **Plan:** `specs/014-estorno-categoria-despesa/plan.md` (aprovado em 2026-12-29)
- **Branch:** `feat/014-estorno-categoria-despesa`
- **Aprovado em:** 2026-12-29 ("aprovo as tarefas da spec 014")

Uma tarefa por vez, em ordem. Marque `[x]` ao concluir. Commit: `feat(014): descrição (T01)`.

- [x] T01 — Migration `0017_estorno.sql` (colunas, restrições, índice, gatilho, `resolve_statement_line` a partir da
  `0012`, rollback comentado) e `supabase/tests/0017_test.sql`. **Pronto quando:** num Postgres descartável a
  migration roda duas vezes sem erro e o teste passa, incluindo exclusão de despesa, empresa, perfil e desfazer
  importação com estorno vinculado. (CA8)
- [x] T02 — Regra em `core/reversal.ts`, campos novos em `types.ts` e `core/__tests__/reversal.test.ts` registrado
  em `scripts/run-tests.ts`. **Pronto quando:** testes de categorias oferecidas, ordem das candidatas, cópia da
  despesa e limite da soma passam. (CA1, CA7, CA8)
- [x] T03 — Cálculos lendo o estorno como despesa negativa: DRE, rankings, `computePeriodMetrics`, resultado do
  projeto e base de imposto. **Pronto quando:** testes de compra + estorno = 0 (caixa e competência), Receita Bruta,
  cartões, saldo igual e entrada comum inalterada passam, e cada teste de `'income'` em `src/` e `server/` foi
  conferido. (CA2, CA3, CA4, CA9, CA10, CA11)
- [x] T04 — **Editar lançamento**: opção "É estorno de uma despesa", categorias de despesa e despesa original;
  `transactionEdit.ts` e exclusão no modo demonstração. **Pronto quando:** salvar e desmarcar funcionam, salvar sem
  categoria é recusado e uma entrada comum continua como hoje. (CA1, CA7, CA8, CA9)
- [x] T05 — **Conciliação**: a mesma opção ao criar a partir de linha de entrada (`reconciliationPlan.ts`,
  `ReconciliationView.tsx`), sem "Salvar como regra". **Pronto quando:** testes em `extrato.test.ts` cobrem a
  gravação da marca e a recusa em linha de saída. (CA5, CA6, CA8)
- [x] T06 — Exibição: identificação "Estorno" na lista (computador e celular) e total negativo na DRE sem parecer
  gasto. **Pronto quando:** as duas telas mostram isso no modo demonstração. (CA2)
- [x] T07 — Restauração de backup preenche `is_reversal`, `off_statement` e `created_transaction_ids` ausentes; parágrafo
  em `docs/architecture.md`. **Pronto quando:** teste restaura um backup sem esses campos no SQL gerado, e
  `npx tsc --noEmit && npm test && npm run build` passam.
- [x] T08 — Aplicar a `0017` no Supabase pelo navegador (já autorizado), depois de T01. **Pronto quando:** as colunas
  e as funções novas aparecem no banco.
- [x] T09 — PR para `dev` e promoção para `main`. **Pronto quando:** o deploy passa no healthcheck.
- [x] T10 — Verificação no cfo (`/sdd-verify 014`), com conta "ZZ Teste" para os casos que criam dados, apagada ao
  final. **Pronto quando:** CA1–CA11 registrados na spec com evidência, ou marcados como não verificados e o motivo.

## Notas de execução
(decisões e descobertas durante a implementação; mudança de escopo → parar e atualizar a spec)

- T03: os demais testes de `'income'` em `src/` e `server/` são saldo, caixa, exibição ou papel de importação, e não mudam
  (saldo das contas, caixa antes do projeto, risco de caixa em 45 dias, agenda, conciliação).
- T03: a base de imposto virou a função `revenueTaxBase` (`healthEngine.ts`), para ter teste.
- T08 (2026-12-29): `0017` aplicada no Supabase pelo SQL Editor (conteúdo conferido por hash) e verificada por consulta de
  leitura: colunas, gatilho, restrição, função do extrato e permissão de `authenticated`.
- T09 (2026-12-29): PRs #61 (`dev`) e #62 (`main`); deploy da `main` passou e o cfo respondeu 200.
- T10 (2026-12-29): CA1–CA11 registrados na spec; CA4 com ressalva sobre o valor do saldo escrito no critério.
