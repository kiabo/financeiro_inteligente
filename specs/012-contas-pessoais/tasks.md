# Tasks 012 — Contas pessoais separadas das empresas

- **Status:** em-andamento
- **Plan:** `specs/012-contas-pessoais/plan.md` (aprovado em 2026-12-24)
- **Branch:** `feat/012-contas-pessoais` (sai da `dev`)
- **Aprovado em:** 2026-12-24

Uma tarefa por vez, em ordem. Marque `[x]` ao concluir. Commit: `feat(012): descrição (T01)`.
Antes de cada commit: `npx tsc --noEmit && npm test && npm run build`.
Tarefas marcadas **(usuário)** dependem de uma ação sua. Testes no cfo só com dados "ZZ Teste", apagados ao final com a sua confirmação.

**Trava:** nenhum perfil pessoal real é criado antes da T11 (separação já no `cfo`), porque o código atual o mostraria como empresa.

## Parte 1 — Banco e separação (vai para produção antes de existir a tela do Pessoal)
- [x] T01 — Escrever `supabase/migrations/0011_contas_pessoais.sql` (tipo e CPF em `companies`, um perfil por login, token `PES_01`, CPF no cofre, plano de categorias pessoal, categoria 7.4 nas empresas, colunas do movimento espelhado, triggers de excluir/propagar e de bloqueio de transferência entre os lados, `resolve_statement_line`, rollback comentado) e `supabase/tests/0011_test.sql`. **Pronto quando:** roda duas vezes num Postgres descartável; os testes passam, incluindo isolamento entre dois logins e exclusão de lançamento, perfil e empresa. (CA1, CA3)
- [x] T02 — **(usuário)** Autorizar e aplicar a `0011` no Supabase. **Pronto quando:** colunas, categorias, triggers e função conferidos por consulta de leitura, e o cfo atual segue funcionando.
- [x] T03 — Tipos (`Company.kind`, `cpf`, `cnpj` opcional, campos espelhados), `isValidCPF`/`formatCPF` e `workspaceSpace.ts` (`splitWorkspace`). Teste antes, com workspace misto. **Pronto quando:** DRE, saúde, saldos e totais são idênticos com e sem os dados pessoais. (CA2)
- [x] T04 — Servidor: `loadTenantWorkspace` devolve só o recorte Empresas; alertas de análise ignoram `PES_01`; ponte MCP e leitura de recibo recusam o Pessoal. Teste antes. **Pronto quando:** agenda, resumo semanal, alertas e contexto MCP de um workspace misto não têm nenhum termo pessoal. (CA5)
- [x] T05 — Privacidade da IA: CPF como identificador sensível no anonimizador e na verificação de vazamento. Teste antes. **Pronto quando:** CPF com e sem pontuação é mascarado e um vazamento proposital é recusado. (CA6)
- [x] T06 — Navegador: `App.tsx` entrega às telas o recorte da visão atual (por enquanto sempre Empresas); ponte MCP e análise diária usam sempre Empresas. **Pronto quando:** com um perfil pessoal na demonstração local, nenhuma tela de empresas o mostra. (CA2, CA5)

## Parte 2 — Perfil e visão Pessoal
- [x] T07 — Repositório: `createPersonalProfile`, criar/renomear/desativar categorias, equivalentes da demonstração local. Teste antes. **Pronto quando:** o perfil nasce com o plano pessoal; CPF inválido e segundo perfil são recusados. (CA1)
- [x] T08 — Seletor **Empresas | Pessoal**, menu e contexto por visão, seções escondidas voltam à Visão Geral. **Pronto quando:** a troca é lembrada ao recarregar e a lista de telas bate com a tabela do plano. (CA2)
- [x] T09 — `PersonalSettingsView`: criar o perfil, contas e categorias. **Pronto quando:** perfil, conta corrente, cartão, investimento e uma categoria nova funcionam na demonstração local. (CA1)
- [x] T10 — Visão Geral, Lançamentos, Dívidas e Conciliação no Pessoal: resultado sem a movimentação financeira (7.x), textos sem "empresa", naturezas entre sócios só em Empresas, regras salvas presas ao lado em que nasceram. Teste antes para o cálculo. **Pronto quando:** lançamento, parcela de empréstimo e extrato de teste funcionam no Pessoal sem alterar as empresas. (CA2)
- [ ] T11 — Publicar as Partes 1 e 2 (`dev` → `main`). **Pronto quando:** deploy com sucesso; CA1 e CA2 vistos no cfo com perfil "ZZ Teste". (CA1, CA2)
  > 2026-12-24: publicado em `dev` e `main` (deploy ok); no cfo, Empresas inalterada e a visão Pessoal pede a criação do perfil. Falta o usuário criar o perfil (CPF não é digitado pelo agente) para fechar CA1 e CA2.

## Parte 3 — Movimentos entre empresa e Pessoal
- [x] T12 — `crossMovements.ts` (`buildCrossMovement`). Teste antes, um caso por linha da tabela, passando por DRE e saldo. **Pronto quando:** cada caso produz os lados e categorias do plano. (CA3)
- [x] T13 — Declaração manual (`CrossMovementModal`) nas duas visões, gravação num único `insert`, aviso ao excluir lançamento, empresa ou perfil com pontas ligadas (com a contagem). **Pronto quando:** declarar, corrigir o valor e excluir não deixa lado sobrando. (CA3)
- [x] T14 — Declaração pela linha do extrato, dos dois lados; `off_statement` nunca é sugerido. Teste antes. **Pronto quando:** importar os dois extratos sugere ligar o lançamento espelhado e nada é duplicado. (CA3, CA4)

## Parte 4 — CFO virtual e fechamento
- [x] T15 — CFO Virtual na visão Pessoal: perfil inteiro, `profile: 'personal'`, gravação em `PES_01`, instrução de pessoa física. Teste antes. **Pronto quando:** o contexto enviado não tem CPF nem nomes e o das empresas não tem nada pessoal. (CA6)
- [x] T16 — Teste de ponta a ponta de privacidade (MCP, e-mail, WhatsApp, agenda, IA) e `docs/architecture.md`. **Pronto quando:** testes verdes e as duas visões descritas. (CA5, CA6)
- [ ] T17 — Publicar e verificar todos os critérios no cfo (`/sdd-verify 012`). **Pronto quando:** cada CA tem resultado, evidência e data na spec, e os dados "ZZ Teste" foram apagados. (CA1–CA6)
  > 2026-12-24: publicado e registro aberto na spec. Falta verificar os critérios no cfo, depois que o usuário criar o perfil Pessoal.

## Notas de execução
- **T01 (2026-12-24):** `0011` testada em Postgres 17 descartável, rodada duas vezes (28 verificações em `0011_test.sql`); as 20 da `0010` continuam passando com a `0011` aplicada. No teste, excluir uma empresa ou o perfil que tem lançamentos foi aceito e levou junto o outro lado dos movimentos ligados, como o plano previa (o achado do T18 da 008, de que essa exclusão falhava no cfo, não se reproduziu aqui; a causa não foi investigada). O perfil excluído pode ser criado de novo: o `PES_01` arquivado no cofre é substituído.
- **T02 (2026-12-24):** autorizada pelo usuário e aplicada pelo agente no SQL Editor (conteúdo do editor conferido por hash com o arquivo). Conferido por consulta: 5 colunas, CNPJ opcional, 4 gatilhos, 2 índices, funções do extrato e do cofre atualizadas; 1 empresa com a 7.4, nenhum perfil pessoal; 41 lançamentos, nenhum com movimento ligado. A tela de lançamentos do cfo abre normalmente depois da aplicação.
- **T03 (2026-12-24):** o separador é `splitWorkspace` (`core/workspaceSpace.ts`); `Company.kind` é opcional no tipo para os dados antigos da demonstração.
- **T04 (2026-12-24):** o filtro fica em `loadTenantWorkspace` (o backup usa `selectTenantRows` e segue com tudo). A agenda, os avisos e o resumo semanal passam por ele; o alerta de análise crítica exclui `PES_01` na consulta.
- **T05 (2026-12-24):** CPF do cofre é trocado pelo token do perfil em qualquer pontuação, sem casar dentro de números maiores; o vazamento é relatado como "CPF", sem repetir o número na mensagem.
- **T06 (2026-12-24):** as telas, a ponte MCP e a análise diária recebem `splitWorkspace(snapshot, "business")`. A conferência visual com um perfil pessoal na demonstração local fica junto da T09, que cria a tela que gera o perfil.
- **T07 (2026-12-24):** categorias próprias só entram em rendas e despesas (1, 2, 4 e 5); os grupos de movimentação e financeiro são do sistema. Categoria desativada sai das listas de escolha. A demonstração local também ganhou a 7.4 nas empresas.
- **T08 (2026-12-24):** Feito junto com a T09. Regra das telas em core/routes.ts (testada); seletor no topo, lembrado no navegador.
- **T09 (2026-12-24):** Conferido na demonstração local (perfil, corrente, cartão, investimento, categoria nova) e a visão Empresas não mudou.
- **T10 (2026-12-24):** Conferido na demonstração local: despesa, empréstimo e baixa de parcela no Pessoal (principal fora do resultado) sem mudar as empresas. Conciliação depende do banco: regras por lado cobertas por teste; textos ajustados.
- **T12 (2026-12-24):** Um caso por linha da tabela, conferindo DRE, resultado pessoal e saldos (core/__tests__/crossMovements.test.ts).
- **T13 (2026-12-24):** Conferido na demonstração local: pró-labore apareceu nos dois lados; excluir no Pessoal (com aviso) removeu o da empresa. Perfil não tem botão de exclusão na tela.
- **T14 (2026-12-24):** Coberto por teste (integrations/__tests__/crossStatement.test.ts); a tela não existe na demonstração local, só com o banco.
- **T15 (2026-12-24):** Teste do contexto enviado à IA (ai-cfo/__tests__/personalCfo.test.ts); tela conferida na demonstração local sem chamar a IA. A análise automática diária continua só das empresas.
- **T16 (2026-12-24):** Privacidade coberta em server/__tests__/personalSeparation.test.ts, personalCfo.test.ts e cpf.test.ts; arquitetura atualizada.

## Proposta após a verificação de 2026-12-25 (aguarda aprovação)
- [ ] T18: ao trocar entre Empresas e Pessoal, remontar a tela aberta (`key` pelo espaço em `src/App.tsx`), para nenhuma escolha de um lado sobrar no outro (`ReconciliationView` guarda a conta selecionada). Pronto quando: com a Conciliação aberta, a troca mostra só as contas e linhas do lado escolhido, conferido no cfo.
