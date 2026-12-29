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

- [x] T05 — Comparar o relatório com o extrato do painel (P3). Feito pelo agente; a troca de fonte tornou a confirmação do usuário desnecessária. (CA1)

## Servidor (consulta direta; revisto em 2026-12-29)

- [x] T06 — `searchUpdated` e `getPayment` no `MercadoPagoClient`; testes **antes**.
  **Pronto quando:** só há `GET` e chave recusada vira mensagem clara sem a chave. (CA8)

- [x] T07 — `mercadopago/mapper.ts`; testes **antes** para a tabela "Como cada pagamento é tratado".
  **Pronto quando:** data, valor, sinal, tipo e chave conferem; documento, e-mail e id de pessoa não saem do mapeador. (CA1, CA2, CA5, CA9)

- [x] T08 — `mercadopago/statementRunner.ts`, `deps.ts` e `historyService.ts`; testes **antes**.
  **Pronto quando:** um passo por página; retoma após falha; reimportar e período sobreposto dão 0 linhas novas; antes da data de início fica fora. (CA1, CA2, CA7, CA8)

- [x] T09 — Resolver sozinho: venda (ligada ou criada) com taxa, transferência com receita já existente e estorno já lançado; testes **antes**.
  **Pronto quando:** venda menos taxa é igual à linha; aviso ou histórico depois não duplicam; se não fechar, fica na fila. (CA3, CA4, CA5)

## Telas

- [x] T10 — "Importar movimentações" na conexão Mercado Pago; texto, aviso de arquivo e totais por mês na janela.
  **Pronto quando:** `npm run build` passa. (CA1, CA12)

- [x] T11 — Estorno de venda conhecida pela `line_key`; testes **antes**.
  **Pronto quando:** o estorno do Mercado Pago oferece a venda certa e o do Asaas continua igual. (CA3, CA5)

- [x] T12 — `docs/architecture.md` e `specs/README.md`.
  **Pronto quando:** descrevem o que foi construído. (—)

## Publicação e verificação

- [x] T13 — Conferência só de leitura, com dados reais: rodar o mapeamento sobre a consulta e comparar os totais por mês com o extrato do painel.
  **Pronto quando:** maio, junho e outubro batem em quantidade, entradas e saídas. (CA1)

- [x] T16 — Publicar: `tsc`, testes e build verdes, `dev` → `main`, deploy acompanhado.
  **Pronto quando:** o cfo mostra "Importar movimentações" na conexão Mercado Pago. (todos)

- [ ] T17 — Verificação final no **cfo** contra todos os critérios.
  **Pronto quando:** o "Registro de verificação" da spec tem cada CA com resultado, evidência e data; spec, plan e tasks `concluído`. (CA1–CA13)

## Notas de execução
(decisões e descobertas durante a implementação; mudança de escopo → parar e atualizar a spec)
- **T17 (2026-12-29):** a consulta do Mercado Pago é instável: fevereiro veio com 5 ou 9 pagamentos (10 chamadas, o completo em 4); março a outubro, 26 em 10 de 10. Correção dentro do CA1: cada página é lida várias vezes e juntada por id (`searchUpdated`). Com 6 leituras ainda faltaram 2 de 20 anteriores a março (janeiro: 9 ou 7); passou a 15. Não muda o escopo.
- **T01–T02 (2026-12-28):** correção do aviso automático em produção (PRs #47 e #48).
- **T03 (2026-12-28):** programa do portão escrito fora do repositório e conferido com respostas fictícias.
- **T04 (2026-12-28, em andamento):** a conta não tinha configuração nem relatório; a configuração foi criada sem agendamento (`scheduled: false`). O nome do arquivo não vem da lista de relatórios: vem de `GET …/release_report/task/{id}` (ou `…/search`). Situações vistas e não documentadas: `taken` e `data-ready`. Os primeiros pedidos ficaram mais de uma hora sem arquivo. A conta não tem movimento em novembro nem dezembro; o portão usa maio–junho, maio e outubro.
- **T04 (2026-12-29):** concluída; resultado em "Resultado do portão" no plano. T05 aguarda o usuário (o agente já comparou pelo painel). Antes da T06, decidir a fonte (relatório ou consulta de pagamentos) e ajustar o plano (demora, `search`, pares de bloqueio).
- **2026-12-29:** o usuário escolheu a **consulta direta**. Spec, plano e tarefas revistos; T06 em diante substituem as do relatório (a numeração pula a T14 e a T15).
