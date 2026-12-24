# Tasks 008 — Importação completa das operações financeiras

- **Status:** concluído
- **Plan:** `specs/008-importacao-completa-operacoes/plan.md` (aprovado em 2026-12-24)
- **Branch:** `feat/008-importacao-completa-operacoes`
- **Aprovado em:** 2026-12-24

Uma tarefa por vez, em ordem. Marque `[x]` ao concluir. Commit: `feat(008): descrição (T01)`.
Antes de cada commit: `npx tsc --noEmit && npm test && npm run build`.
Tarefas marcadas **(usuário)** dependem de uma ação sua. Testes no cfo só com contas "ZZ Teste", apagadas ao final.

## Parte 1 — Base (vai para produção sozinha, sem mudança no banco)
- [x] T01 — Carregar `transactions` em páginas de 1.000 no navegador e nas leituras do servidor que somam valores. Teste antes. **Pronto quando:** o teste com mais de 1.000 lançamentos devolve todos. (CA10)
- [x] T02 — `updateTransaction` (categoria, competência, descrição) e ação "Editar" em Fluxo & Lançamentos. **Pronto quando:** editar a competência muda o mês na DRE; teste verde.
- [x] T03 — Publicar a Parte 1 (`dev` → `main`). **Pronto quando:** deploy com sucesso e edição vista no cfo.

## Parte 2 — Extrato em duas camadas e transferência
- [x] T04 — Escrever `supabase/migrations/0010_extrato_duas_camadas.sql` (colunas, `statement_line_links` com carga do que já foi conciliado, `statement_rules`, categoria 7.3, `resolve_statement_line`, RLS, GRANTs, rollback comentado). **Pronto quando:** roda duas vezes num Postgres descartável; RLS isola dois tenants; resolver a mesma linha duas vezes é recusado. (CA2, CA3)
- [x] T05 — **(usuário)** Autorizar e aplicar a `0010` no Supabase. **Pronto quando:** tabelas, colunas e função conferidas.
- [x] T06 — `operationTypes.ts`: lista única, sugestão e ações por tipo. Teste antes. (CA1)
- [x] T07 — Funções puras: chave anti-duplicidade, corte pela data de início, saldo do OFX (`LEDGERBAL`) e diferença de saldo. Teste antes. (CA3, CA9)
- [x] T08 — `reconciliationPlan.ts`: ligar, criar, ignorar e transferir; inclui a segunda ponta. Teste antes, passando pelo cálculo real de DRE e saldo. (CA2, CA4, CA5)
- [x] T09 — Importar pelo modelo novo (chave, tipo, saldo, corte) e confirmar/criar/ignorar pela função do banco. **Pronto quando:** reimportar e importar período sobreposto não duplica. (CA2, CA3)
- [x] T10 — Tela: fila de revisão por conta, ação **Transferência** com a conta de destino, painel "saldo do sistema × saldo do banco". **Pronto quando:** funciona com um OFX de teste. (CA4, CA5, CA9)
- [x] T11 — Publicar a Parte 2 e conferir no cfo. **Pronto quando:** CA2–CA5 e CA9 vistos com contas "ZZ Teste".

## Parte 3 — Casos especiais e regras
- [x] T12 — Despesa de outra empresa, pró-labore, distribuição de lucros (7.3), aporte e empréstimo. Teste antes; depois a tela. (CA6)
- [x] T13 — Parcela de empréstimo a partir da linha, com baixa em `debt_installments`. (CA8)
- [x] T14 — Fatura do cartão em categorias, pagamento e desconto da garantia. (CA7)
- [x] T15 — Sugestão de uma linha para a soma de vários lançamentos. (spec, regra 3)
- [x] T16 — Regras: "salvar como regra", aplicação na importação, lista para desativar. (CA2, CA3)
- [x] T17 — Teste de privacidade do extrato no contexto de IA e `docs/architecture.md`. (CA11)
- [x] T18 — Publicar e verificar todos os critérios no cfo (`/sdd-verify 008`). **Pronto quando:** cada CA tem resultado, evidência e data. (CA1–CA11)

## Notas de execução
- **T06:** nas Partes 1 e 2 todas as ações valem para todos os tipos; as ações específicas por tipo (parcela, fatura, outra empresa) entram com a Parte 3.
- **T04/T05 (2026-12-24):** 0010 testada em Postgres descartável (`supabase/tests/`, 20 verificações, rodada duas vezes) e aplicada pelo agente no SQL Editor, a pedido do usuário; conferida por consulta. O teste achou um defeito anterior (não dava para excluir um lançamento conciliado), corrigido pela própria 0010.
- **T01–T03 (2026-12-24):** Parte 1 publicada (2eda1bf). Edição testada na demonstração local; no cfo só foi conferido que o botão aparece, sem alterar dado real. O limite de 1.000 foi validado por teste automático, não com dados reais.
—
- **T11 (2026-12-24):** conferido no cfo com "ZZ Teste A/B" e OFX fictícios, depois apagados. CA2: linha igual a um lançamento manual foi sugerida e confirmada sem criar outro. CA3: mesmo arquivo recusado; período sobreposto trouxe 1 linha nova e 3 já importadas. CA4: transferência gerou um lançamento (A → B, 7.1), fora da DRE; o extrato de B foi ligado a ele. CA5: linha sem classificação ficou na fila e não alterou o saldo do sistema. CA9: diferença igual às linhas pendentes; 0 na conta B com a fila vazia. CA2 com cobrança vinda de integração não foi testado na tela.
- **T12 (2026-12-24):** pró-labore, participação, distribuição e empréstimo recebido são o campo "Entre empresa e sócios" de Criar lançamento; despesa de outra empresa é o campo "De quem é a despesa?" (transferência + despesa, marcadas na observação para o casamento não sugeri-las no extrato da outra conta); aporte e empréstimo entre empresas usam Transferência. Sem mudança no banco. Tela ainda não vista no cfo (fica no T18).
- **T13 (2026-12-24):** sem mudança no banco: a baixa usa `payDebtInstallment` (principal 7.2 + juros 8.2) e a linha é ligada aos dois; o que o banco cobrar acima da parcela vira encargo 8.2, e valor menor é recusado. São duas gravações: se a segunda falhar, a parcela fica baixada (não paga duas vezes) e a linha continua na fila, onde a sugestão por soma (T15) a liga aos lançamentos.
- **T14 (2026-12-24):** a ação "Fatura do cartão" na linha do pagamento (ou do desconto da garantia) grava numa só operação a transferência para o cartão e as despesas por categoria; a soma precisa fechar com a linha. Fatura já lançada à mão continua sendo quitada por Transferência. O teste achou um resíduo de ponto flutuante no saldo ("-R$ 0,00"), corrigido em `computeAccountBalances`.
- **T15 (2026-12-24):** sugestão por soma (2 a 6 lançamentos do mesmo sentido, até 5 dias de distância, soma exata). Sempre pede confirmação; não entra no "Confirmar exatas".
- **T16 (2026-12-24):** regra por conta (sentido + trecho da descrição → categoria, conta de destino ou as duas), salva junto da decisão e aplicada só na importação, em linha sem nenhuma sugestão; o que ela cria fica marcado "Por regra" e a lista permite desativar e reativar. Linhas que já estavam na fila não são reprocessadas. Produto e projeto não entram na regra (a tabela não tem essas colunas).
- **T18 (2026-12-24):** publicado e verificado; 10 critérios ok e o CA10 sem verificação no cfo (registro na spec). O usuário aceitou o teste automático como evidência do CA10 e a spec foi concluída no mesmo dia. Achado fora do escopo: excluir uma empresa com lançamentos falha mostrando o erro do banco em inglês.
