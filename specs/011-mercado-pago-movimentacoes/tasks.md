# Tasks 011 — Mercado Pago: movimentações da conta

- **Status:** em-andamento
- **Plan:** `specs/011-mercado-pago-movimentacoes/plan.md` (aprovado em 2026-12-28)
- **Branch:** `feat/011-mercado-pago-movimentacoes` (saindo da `dev`)
- **Aprovado em:** 2026-12-28 ("aprovo as tarefas")

Uma tarefa por vez, em ordem. Marque `[x]` ao concluir. Commit: `feat(011): descrição (T01)`.
Antes de cada commit: `npx tsc --noEmit && npm test` (e `npm run build` nas tarefas de tela).
Regras duras: chave, nomes, documentos e relatórios reais nunca são impressos nem commitados; os testes usam respostas e CSV fictícios. Sem migration.

## Aviso automático (não depende do relatório)

- [x] T01 — Teste **antes** em `module6Server.test.ts`; regra única "é recebimento desta conta" (usada em `adapters/mercadopago.ts` e `history/mappers.ts`); o aviso de pagamento feito pela própria conta sai como `ignored`, inclusive estorno.
  **Pronto quando:** compra e estorno de compra são ignorados, recebimento segue igual, e falha ao identificar a conta devolve erro (o Mercado Pago reenvia). (CA11)

- [x] T02 — Publicar a correção: `tsc`, testes e build verdes, `dev` → `main`, deploy acompanhado.
  **Pronto quando:** o cfo responde com a versão nova. (CA11)

## Portão: relatório real

- [x] T03 — Programa temporário (não commitado) que usa a chave já guardada da conexão da empresa: lê e **anota** a configuração de relatório, cria ou só acrescenta colunas e `compensate_detail`, pede os relatórios, consulta um recebimento e uma compra, e mostra só estrutura (cabeçalhos, contagens, somas por tipo e sinal, formatos).
  **Pronto quando:** contra respostas fictícias, o programa roda até o fim sem mostrar chave, nomes nem documentos, e não chama agendamento. (CA8, CA9)

- [x] T04 — **(com o seu ok)** Rodar o programa com a conta real, onde a chave de cifragem existe, e conferir P1, P2 e P4 a P8 do plano (inclui um mês anterior à configuração e o mesmo período duas vezes).
  **Pronto quando:** cada ponto tem resultado registrado no plano; a configuração anterior está anotada. (CA1, CA2, CA3, CA6)

- [ ] T05 — **(usuário)** Comparar um mês do relatório (quantidade, soma das entradas e das saídas) com o extrato do aplicativo do Mercado Pago (P3).
  **Pronto quando:** o P3 está registrado no plano com a decisão do portão. Se P1, P2 ou P3 falhar, **paro** e voltamos à spec; se outro ponto falhar, ajusto o plano antes da T06. (CA1)

## Servidor

- [ ] T06 — `mercadopago/reportClient.ts` e, em `history/providerClients.ts`, `getText` e `getPayment(id)` (`null` no 404); testes **antes**.
  **Pronto quando:** o cliente só chama os cinco endereços do plano, os únicos `POST`/`PUT` configuram e pedem relatório, e chave recusada vira mensagem clara sem a chave. (CA8)

- [ ] T07 — `mercadopago/reportCsv.ts`, exportando `splitCsvLine` de `reconciliationEngine.ts`; testes **antes** com um CSV fictício no formato visto no portão.
  **Pronto quando:** lê pelos nomes das colunas, soma entradas e saídas em centavos e ignora colunas sensíveis. (CA1, CA9)

- [ ] T08 — `mercadopago/reportMapper.ts`; testes **antes** para a tabela "Como cada linha é tratada".
  **Pronto quando:** tipo, destino, sinal e dia de São Paulo conferem; linhas idênticas ganham `:2`, `:3`; documentos saem mascarados; `initial_available_balance` e `total` não viram linha. (CA1, CA2, CA5, CA9)

- [ ] T09 — `buildDayWindows(start, end, 60)` em `historyPeriod.ts`; em `historyRunner.ts`, `cursor.report`, `PublicRun.waiting` e partes conforme a origem; testes **antes**.
  **Pronto quando:** 12 meses viram 7 janelas contíguas e sem sobreposição; Asaas e Sicoob continuam com os testes verdes. (CA1)

- [ ] T10 — `mercadopago/reportRunner.ts` e `reportDeps.ts`: iniciar, pedir, esperar, baixar e gravar 25 linhas por passo; encaminhar `mercadopago` + `statement` em `historyService.ts`; testes **antes**.
  **Pronto quando:** relatório em preparo devolve `waiting`; após 30 minutos falha e "Retomar" pede de novo; cancelar funciona; passo repetido e período sobreposto dão 0 linhas novas; linhas antes da data de início ficam de fora; tudo o que não se resolve sozinho vai para a fila. (CA1, CA2, CA5, CA7, CA8)

- [ ] T11 — No mesmo executor, resolver sozinho: recebimento (ligado ou criado com receita cheia), taxa 2.2 (ligada, criada ou ajustada), antecipação (8.2), estorno já existente e regras do titular; testes **antes**.
  **Pronto quando:** receita menos taxa é igual à linha; aviso ou histórico depois da importação não duplicam; se a conta não fechar, a linha fica na fila; erros citam só o `SOURCE_ID`. (CA3, CA4, CA5, CA9)

- [ ] T12 — Saldo do banco (última linha) e da véspera da data de início, como na 009; testes **antes**.
  **Pronto quando:** com fila vazia e saldo inicial correto nos dados fictícios, a diferença é R$ 0,00; sem saldo no relatório, a tela não mostra diferença. (CA6)

## Telas

- [ ] T13 — "Importar movimentações" na conexão Mercado Pago com chave (`IntegrationsHubView.tsx`); em `HistoryImportModal.tsx`, texto próprio, estado "preparando" com nova consulta a cada 15 s, aviso de arquivo na mesma conta e período e totais por mês; `types.ts`.
  **Pronto quando:** `npm run build` passa e, em teste local com o Mercado Pago simulado, dá para preparar, sair, retomar, importar, ver o aviso antes de gravar e desfazer. (CA1, CA8, CA12, CA13)

- [ ] T14 — Estorno de recebimento conhecido: `fetchRefundableCharges`, `reconciliationPlan.ts` e `ReconciliationView.tsx` passam a tirar a origem do começo da `line_key`; testes **antes**. Atualizar da `dev` antes (a 014 mexe nos mesmos arquivos).
  **Pronto quando:** um estorno na fila do Mercado Pago oferece a cobrança certa e o do Asaas continua igual. (CA3, CA5)

- [ ] T15 — Seção do extrato do Mercado Pago em `docs/architecture.md` e status em `specs/README.md`.
  **Pronto quando:** os documentos descrevem o que foi construído. (—)

## Publicação e verificação

- [ ] T16 — Publicar: `tsc`, testes e build verdes, `dev` → `main`, deploy acompanhado.
  **Pronto quando:** o cfo mostra "Importar movimentações" na conexão Mercado Pago. (todos)

- [ ] T17 — Verificação final no **cfo**, com você, contra todos os critérios: importar e comparar um mês com o aplicativo (CA1); reimportar (CA2); recebimentos e taxas na Conciliação e na DRE (CA3, CA4); fila (CA5); diferença de saldo com a fila vazia (CA6); data de início (CA7); nada alterado no Mercado Pago (CA8); textos gravados e log (CA9); testes (CA10, CA11); aviso de arquivo (CA12); desfazer e reimportar (CA13).
  **Pronto quando:** o "Registro de verificação" da spec tem cada CA com resultado, evidência e data; spec, plan e tasks `concluído`. (CA1–CA13)

## Notas de execução
(decisões e descobertas durante a implementação; mudança de escopo → parar e atualizar a spec)
- **T01–T02 (2026-12-28):** correção do aviso automático em produção (PRs #47 e #48).
- **T03 (2026-12-28):** programa do portão escrito fora do repositório e conferido com respostas fictícias.
- **T04 (2026-12-28, em andamento):** a conta não tinha configuração nem relatório; a configuração foi criada sem agendamento (`scheduled: false`). O nome do arquivo não vem da lista de relatórios: vem de `GET …/release_report/task/{id}` (ou `…/search`). Situações vistas e não documentadas: `taken` e `data-ready`. Os primeiros pedidos ficaram mais de uma hora sem arquivo. A conta não tem movimento em novembro nem dezembro; o portão usa maio–junho, maio e outubro.
- **T04 (2026-12-29):** concluída; resultado em "Resultado do portão" no plano. T05 aguarda o usuário (o agente já comparou pelo painel). Antes da T06, decidir a fonte (relatório ou consulta de pagamentos) e ajustar o plano (demora, `search`, pares de bloqueio).
