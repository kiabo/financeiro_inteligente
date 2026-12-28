# Tasks 010 — Banco por API: Sicoob

- **Status:** concluído
- **Plan:** `specs/010-bancos-por-api/plan.md` (aprovado em 2026-12-27)
- **Branch:** `feat/010-extrato-sicoob` (saindo da `dev`)
- **Aprovado em:** 2026-12-27 ("aprovo as tarefas")

Uma tarefa por vez, em ordem. Marque `[x]` ao concluir. Commit: `feat(010): descrição (T01)`.
Antes de cada commit: `npx tsc --noEmit && npm test` (e `npm run build` nas tarefas de tela).
Regras duras: certificado, chave, senha e client id nunca são lidos, impressos nem commitados; os testes usam certificados gerados na hora e dados fictícios.

## Conferências antes de construir

- [x] T01 — Do servidor, sem credencial nenhuma, chamar os endereços de login e de consulta do Sicoob.
  **Pronto quando:** os dois respondem com recusa do próprio banco (e não bloqueio ou falta de conexão); senão, **paro** e reviso o plano. (CA1)

- [x] T02 — **(usuário)** Rodar o teste que consulta o mês atual duas vezes e compara os `transactionId`. Eu preparo o programa; o IP do seu computador precisa estar cadastrado no aplicativo de novo.
  **Pronto quando:** o programa diz quantos identificadores se repetiram (esperado: todos). Se algum mudar, **paro** e reviso a anti-repetição. (CA4)

## Servidor

- [x] T03 — `history/maskDocuments.ts`: tirar de `providerClients.ts` e reconhecer também `99.999.999 9999-99` e a raiz de CNPJ; teste **antes**.
  **Pronto quando:** os testes novos passam e os do Asaas continuam verdes. (CA8)

- [x] T04 — `sicoob/certificate.ts` (abrir `.pfx` e conferir) e `openssl` no `Dockerfile`; testes **antes** (formato novo e antigo, senha errada, chave que não combina, vencido, sem "Autenticação de Cliente").
  **Pronto quando:** os testes passam e nenhuma mensagem de erro traz senha, chave ou saída do `openssl`. (CA1, CA6)

- [x] T05 — `sicoob/sicoobClient.ts` (token, saldo, extrato); testes **antes** com um servidor falso que exige certificado.
  **Pronto quando:** só há `POST` no token e `GET` nas consultas; `401` e `429` viram mensagens claras; nada secreto aparece em erro. (CA1, CA6)

- [x] T06 — `sicoob/sicoobMapper.ts`; testes **antes** com movimentações fictícias no formato real.
  **Pronto quando:** sinal, tipo, data, descrição e favorecido conferem; o documento nunca é guardado; lançamento futuro fica de fora. (CA3, CA8, CA9)

- [x] T07 — `sicoob/sicoobRunner.ts`, desvio por provedor em `history/` e `historyPeriod.ts`; testes **antes**.
  **Pronto quando:** um mês por passo; retoma após falha; reimportar e período sobreposto dão 0 linhas novas; respeita a data de início; mês indisponível não derruba a execução; saldo gravado quando o período chega a hoje. (CA2, CA4, CA5)

## Banco de dados

- [x] T08 — `supabase/migrations/0015_extrato_sicoob.sql` (provedor `sicoob` e função `undo_statement_import`), testada num Postgres 17 descartável.
  **Pronto quando:** roda duas vezes sem erro; o desfazer apaga só o que deve, mantém o que está ligado a outra importação e outro titular não consegue chamá-lo sobre dados alheios. (CA7)

## Rotas e telas

- [x] T09 — `sicoob/sicoobRoutes.ts` (criar, trocar certificado, testar), `server.ts` e proteção do `PATCH`; testes **antes**.
  **Pronto quando:** nenhuma resposta traz certificado, chave, senha, client id ou número completo da conta; **Testar** não grava linha nem lançamento. (CA1, CA6)

- [x] T10 — Tela Integrações: nova conexão Sicoob, cartão com validade do certificado, **Testar** e **Trocar certificado**.
  **Pronto quando:** `npm run build` passa e o fluxo funciona em teste local com o servidor falso. (CA1, CA6)

- [x] T11 — Janela **Importar movimentações** para o Sicoob, com o aviso de linhas já vindas de arquivo no mesmo período.
  **Pronto quando:** importa, mostra o resumo por mês e aplica as regras; o aviso aparece antes de gravar. (CA2, CA4)

- [x] T12 — `importUndo.ts` e o cartão **Importações** com **Desfazer** na Conciliação; testes **antes** para o cálculo.
  **Pronto quando:** a tela lista o que sai e o que fica antes de confirmar, e só apaga depois da confirmação. (CA7)

- [x] T13 — `docs/architecture.md`, `.env.example` (`SERVER_PUBLIC_IP`) e status em `specs/README.md`.
  **Pronto quando:** os documentos descrevem o que foi construído. (—)

## Publicação e verificação

- [x] T14 — **(com o seu ok)** Aplicar a `0015` no Supabase e gravar `SERVER_PUBLIC_IP` no env do `main`.
  **Pronto quando:** a consulta de conferência mostra o provedor novo e a função; a variável está no servidor. (CA7)

- [x] T15 — Publicar: `tsc`, testes e build verdes, `dev` → `main`, deploy acompanhado.
  **Pronto quando:** o cfo responde e mostra a opção Sicoob. (todos)

- [x] T16 — **(usuário)** No cfo, cadastrar a conexão (client id, número da conta, certificado e senha) e clicar em **Testar**.
  **Pronto quando:** o Testar responde sucesso. (CA1)

- [x] T17 — Verificação final no **cfo** contra todos os critérios: importar dezembro e comparar com o aplicativo do Sicoob (CA2, com você); favorecidos (CA3); reimportar (CA4);
  diferença de saldo com a fila vazia (CA5); segredos ausentes de respostas e logs (CA6); desfazer e reimportar (CA7); CPF/CNPJ ausentes das linhas (CA8); testes (CA9).
  **Pronto quando:** o "Registro de verificação" tem cada CA com resultado, evidência e data; spec, plan e tasks `concluído`. (CA1–CA9)

## Notas de execução
(decisões e descobertas durante a implementação; mudança de escopo → parar e atualizar a spec)
- **T01 (2026-12-27):** do contêiner de produção, login e consulta responderam `403` com mensagem do próprio Sicoob (certificado ausente): o servidor alcança o banco. O `openssl` já existe na imagem.
- **Ordem:** enquanto a T02 espera o usuário, sigo com T03–T06, que não dependem do resultado. A T07 só começa depois.
- **T08 (2026-12-27):** `0015` testada num Postgres 17 descartável (migrations 0001–0015 com papéis e `auth` simulados; a 0015 rodou duas vezes). Desfazer: 5 criados → 3 apagados, 2 mantidos (um ligado a outra importação, um par entre empresa e Pessoal); o já existente ficou; outro titular recebe "não encontrada"; sem login não executa. Feita antes da T07 por não depender da T02.
- **T02 (2026-12-27):** rodada pelo usuário com a conta real. Mês atual 21/21 e anterior 15/15 com o mesmo `transactionId` nas duas consultas, sem repetidos. A resposta vem como `{ mensagens, resultado }`.
- **T10–T12 (2026-12-27):** telas conferidas num ambiente local descartável (banco de mentira com certificado, dados inventados, sem Supabase real): cadastrar, Testar, aviso de PDF no período, desfazer apagando o criado, importar (4 linhas, resumo por mês, avisos dos meses sem extrato) e cartão Importações. Pix recebido entra como "Outros" (a lista da 008 não tem esse tipo).
- **T14 (2026-12-27):** com o ok do usuário ("pode fazer os três passos"): `0015` aplicada no Supabase (texto do editor com o mesmo SHA-256 do arquivo; consulta de leitura com os 3 CHECK aceitando `sicoob` e a função só para usuário logado, `SECURITY INVOKER`); `SERVER_PUBLIC_IP` gravado no `main.env`.
- **T15 (2026-12-27):** publicada (PRs #39 e #40; deploys `dev` e `main` com sucesso). No cfo: página `200`, rota do Sicoob sem login `401`, diálogo de nova conexão mostra o Sicoob e o endereço do servidor.
- **T16 (2026-12-28):** o usuário cadastrou a conexão no cfo e o **Testar** respondeu com sucesso (CA1, caminho feliz, com o banco real).
- **T17, em andamento (2026-12-28):** o usuário desfez no cfo a importação do PDF do Sicoob (20 linhas, nenhum lançamento criado): a conta ficou com 0 linhas a classificar e sem importações (CA7, remoção das linhas, com dados reais).
- **T17 (2026-12-28), importação no cfo:** linhas de 30/11 e de dezembro na fila, todas com favorecido ou pagador (CA3); nenhum CPF ou CNPJ no texto das linhas na tela (CA8); saldo do banco gravado. A diferença de saldo indica que o saldo inicial é o do **fim** de 30/11 (as linhas desse dia contam duas vezes): aguardando o usuário conferir no aplicativo do banco.
- **T17 (2026-12-28), saldo inicial:** com a confirmação do usuário, o saldo inicial da conta foi corrigido no cfo para o valor do fim de 30/11, com data 01/12 (o valor foi calculado a partir do saldo do banco; falta saber se o usuário o conferiu no aplicativo). Em seguida: desfazer a importação e importar de novo.
- **T17 (2026-12-28):** importação desfeita no cfo pelo usuário (linhas removidas, 0 a classificar); vai importar de novo.
- **T17 (2026-12-28), reimportação com o saldo inicial corrigido:** 22 linhas, todas de dezembro; 15 de novembro fora do período da conta; 22 com favorecido ou pagador (CA3); nenhum CPF ou CNPJ nas linhas (CA8); saldo inicial + entradas − saídas = saldo do banco, no centavo (base do CA2 e do CA5; falta o usuário comparar com o aplicativo e classificar a fila). Próximo: CA4.
- **T17 (2026-12-28), encerramento:** reimportar deu 0 linhas novas (CA4); segredos ausentes da resposta da lista de conexões e do registro do servidor (CA6); o usuário conferiu dezembro no aplicativo do banco, tudo bateu (CA2), e classificou a fila: diferença R$ 0,00 (CA5). Spec concluída.
