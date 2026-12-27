# Tasks 013 — Categoria de refeições e tela de categorias das empresas

- **Status:** concluído
- **Plan:** `specs/013-categorias-empresas/plan.md` (aprovado em 2026-12-27)
- **Branch:** `feat/013-categorias-empresas` (sai da `dev` atualizada)
- **Aprovado em:** 2026-12-27

Uma tarefa por vez, em ordem. Marque `[x]` ao concluir. Commit: `feat(013): descrição (T01)`.
Antes de cada commit: `npx tsc --noEmit && npm test && npm run build`.
Tarefas marcadas **(usuário)** dependem de uma ação sua. A aplicação da `0013` (T02) foi autorizada junto
com a aprovação das tarefas.

## Parte 1 — Banco
- [x] T01 — `supabase/migrations/0013_categoria_refeicoes.sql` (função de criação do plano de contas com a
  4.4, a partir da `0010`; inclusão nas empresas existentes; rollback comentado) e
  `supabase/tests/0013_test.sql`. **Pronto quando:** roda duas vezes num Postgres descartável e o teste
  passa: empresa nova nasce com uma 4.4, empresa antiga ganha a sua, Pessoal não recebe. (CA1, CA2)
- [x] T02 — **(usuário: autorizar)** Aplicar a `0013` no Supabase. **Pronto quando:** consultas de leitura
  mostram a função atualizada, exatamente uma 4.4 em cada empresa e nenhuma mudança no Pessoal.
  (CA1, CA2)

## Parte 2 — Regras (testes antes)
- [x] T03 — `src/modules/core/categoryRules.ts`: grupos editáveis, o que cada categoria permite e a
  validação do nome. **Pronto quando:** há teste para categoria padrão, grupos 7.0 e 8.0, nome repetido
  (inclusive com outra caixa ou sem acento), CPF, CNPJ e nome do Cofre. (CA8, CA9)
- [x] T04 — `createCategory` e `updateCategory` para empresas, usando essas regras, e a 4.4 no modo de
  demonstração. **Pronto quando:** os testes criam, renomeiam, desativam e reativam numa empresa, as
  recusas funcionam, uma despesa na 4.4 aparece na DRE dentro de Despesas Fixas e o teste do Pessoal
  continua passando. (CA4, CA5, CA6, CA7, CA8, CA9)
- [x] T05 — Regra aprendida na Conciliação deixa de aplicar categoria desativada. **Pronto quando:** há
  teste com a categoria desativada (a linha fica na fila) e reativada (a regra volta a valer). (CA7)

## Parte 3 — Tela e publicação
- [x] T06 — `CategoryGroups.tsx`, extraído de `PersonalSettingsView.tsx`. **Pronto quando:** o Pessoal usa o
  componente, com os mesmos textos, ações e aparência. (CA7)
- [x] T07 — Aba "Plano de contas" em "Cadastros & Hierarquia Flexível", com escolha da empresa, grupos 1.0
  a 6.0 editáveis e 7.0 e 8.0 só para leitura. **Pronto quando:** no ambiente local em demonstração dá para
  criar, renomear, desativar e reativar; categoria padrão não tem "Desativar"; a recusa mostra o motivo.
  (CA5, CA6, CA7, CA8, CA9)
- [x] T08 — `docs/architecture.md` e publicação em `dev` e `main`. **Pronto quando:** os dois deploys passam e
  a aba abre no cfo sem erro no console. (CA3, CA5)
- [x] T09 — Verificação final no cfo contra todos os critérios (`/sdd-verify 013`), com uma categoria de
  teste que termina desativada. **Pronto quando:** CA1–CA9 têm resultado, evidência e data na spec.
  (CA1–CA9)

## Notas de execução
(decisões e descobertas durante a implementação; mudança de escopo → parar e atualizar a spec)

- Antes da T01: levar para a `dev` os registros ainda sem commit das specs 009 e 013.
- T01: os testes SQL das specs anteriores rodam cada um num banco limpo; com a 0013 aplicada, 0010 (20),
  0011 (28) e 0012 (23) continuam passando, e o da 0013 tem 5 verificações.
- T02: aplicada pelo SQL Editor com autorização do titular, conteúdo do editor igual ao arquivo (SHA-256).
- T07: conferida no modo de demonstração local antes de publicar.
- Deploy da `main` de 2026-12-25 (só documentação) havia falhado com erro 255 (SSH) sem eu notar; os
  desta spec passaram.
