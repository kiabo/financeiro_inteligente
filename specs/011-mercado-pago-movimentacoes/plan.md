# Plan 011 — Mercado Pago: movimentações da conta

- **Status:** aprovado
- **Spec:** `specs/011-mercado-pago-movimentacoes/spec.md` (aprovada em 2026-12-28)
- **Criado em:** 2026-12-28
- **Aprovado em:** 2026-12-28

## Abordagem
Três etapas, nesta ordem:

1. **Corrigir o aviso automático** (CA11). Não depende do relatório e pode ser publicada primeiro.
2. **Portão: gerar um relatório real e conferir.** Se não cobrir o CA1, parar e voltar à spec.
3. **Importação**, no mesmo caminho do Asaas (009) e do Sicoob (010): execução em passos, uma linha por movimentação, chave anti-repetição, fila e regras.

**Fonte: relatório de liberações** (`release_report`). Tem colunas separadas de entrada e saída, saldo a cada linha (`BALANCE_AMOUNT`), valor bruto e taxas.
Descartado o de dinheiro em conta (`settlement_report`): não tem saldo, não declara o sinal das saídas e a documentação diz que ele **não traz nada anterior à data
em que foi configurado**. A escolha final é do portão.

**Sem migration.** `import_runs` já aceita `mercadopago` e `kind = 'statement'`; o andamento do relatório fica em `import_runs.cursor` (JSON); a função
`resolve_statement_line` já liga uma linha a mais de um lançamento.

## O que a documentação diz (consultada em 2026-12-28)
- Endereços: `GET/POST/PUT /v1/account/release_report/config`, `POST /v1/account/release_report` (`begin_date`, `end_date` em UTC; resposta 202),
  `GET …/list`, `GET …/:file_name` (CSV). Há também `…/schedule`, que **não será usado**.
- No máximo **60 dias** por relatório; leva "alguns minutos".
- Tipos (`DESCRIPTION`): `payment`, `refund`, `chargeback`, `dispute`, `payout` (saque ou Pix do saldo), `asset_management_gain/loss` (rendimento),
  `reserve_for_*` (bloqueios), `fee-release_in_advance`, `credit_payment`, entre outros.
- **Não diz:** se compras com saldo aparecem, se `SOURCE_ID` é o id do pagamento, até onde dá para voltar, se há nome do destinatário, qual o separador decimal.

## Etapa 0 — Portão: relatório real
Script temporário (fora do repositório depois de usado), que usa a chave **já guardada** da conexão da empresa. Ele lê a configuração de relatório existente,
cria-a se não houver (autorizado na spec), gera os relatórios e mostra **só a estrutura**: cabeçalhos, quantidade e soma por tipo e sinal. Nada de nomes,
documentos ou chave. Roda onde a chave de cifragem estiver disponível (máquina local ou contêiner de produção), sem imprimi-la.

| # | Conferir | Se falhar |
|---|---|---|
| P1 | Compras com saldo e Pix enviado aparecem | **Parar**, voltar à spec |
| P2 | Um período anterior à configuração vem com dados, até a data de início da conta | **Parar**: decidir se o passado entra por arquivo |
| P3 | Quantidade, entradas e saídas de um mês batem com o extrato do aplicativo (o usuário compara) | **Parar** |
| P4 | Saldo anterior + valor = `BALANCE_AMOUNT` de cada linha | Sem conferência de saldo por linha; rever item 14 |
| P5 | Dois relatórios do mesmo período dão as mesmas linhas (para a chave anti-repetição) | Rever a chave |
| P6 | `SOURCE_ID` de um recebimento é o mesmo id de `GET /v1/payments/{id}` | Rever a ligação com recebimentos (CA3) |
| P7 | O que `GET /v1/payments/{id}` informa numa compra (descrição, nome de quem recebeu) | Linha mostra só o que o relatório traz |
| P8 | Formato: separador, decimal, datas, `GROSS_AMOUNT` e taxas num recebimento | Ajustar o leitor |

O resultado é registrado neste plano antes de continuar.

### Resultado do portão (2026-12-29)
Conta real da empresa, sem valores nem nomes aqui. **O relatório de liberações passou.**

| # | Resultado |
|---|---|
| P1 | Ok. Compras com saldo, assinaturas, Pix enviado e Pix pago por QR aparecem |
| P2 | Ok. Períodos anteriores à configuração vieram completos |
| P3 | Quantidade, entradas e saídas de maio–junho, julho e outubro iguais às do extrato no painel (comparado pelo agente; falta o usuário confirmar) |
| P4 | Ok. Saldo anterior + valor = `BALANCE_AMOUNT` em todas as linhas |
| P5 | Ok. Todas as linhas de maio aparecem iguais no período maio–junho |
| P6 | Ok. `SOURCE_ID` de recebimento é o id do pagamento |
| P7 | Compra traz descrição, sem nome de quem recebeu (só id e documento, que não serão guardados). `payout` não existe em `/v1/payments` (404) |
| P8 | Separador `;`, decimal com ponto, datas ISO com `-03:00`; a ordem das colunas não é a pedida |

O que difere do previsto:
- **Demora:** o primeiro relatório levou cerca de 1h25; o de julho, pedido depois, menos de 20 minutos. Os 30 minutos para dar o pedido como falho são pouco.
- **Andamento:** `pending` → `taken` → `data-ready` → pronto. O nome do arquivo vem de `GET …/release_report/search`; `…/list` devolveu lista vazia.
- **Período sem movimento** também gera arquivo (só saldo inicial e total).
- **Bloqueios:** cada saída vem com um par `reserve_for_*` que se anula, mesmo com `compensate_detail`. Os pares anulados não podem ir para a fila.
- **Pix pago por QR** vem como `payout`, sem nome.
- **Configuração:** não havia nenhuma; foi criada sem agendamento (`scheduled: false`).

Alternativa medida: `GET /v1/payments/search` responde em segundos e trouxe compras e Pix enviado, mas **faltou o Pix pago por QR** (19 de 20 movimentos).

## Arquivos afetados

### Aviso automático (etapa 1)
- `server/integrations/webhooks/adapters/mercadopago.ts`: `createMercadoPagoAdapter` recebe também como descobrir o id da conta dona da chave
  (padrão: `MercadoPagoClient.identifyAccount`). Se `collector_id` for outro, o evento sai como `ignored`, "pagamento feito por esta conta", inclusive estorno.
  Se não der para identificar a conta, erro (o Mercado Pago reenvia).
- A regra "é recebimento desta conta" passa a ser uma função única, usada aqui e em `history/mappers.ts`.

### Importação (etapa 3), pasta nova `server/integrations/mercadopago/`
- `reportClient.ts`: só os cinco endereços acima, fixos no código. Os únicos `POST`/`PUT` são configurar e pedir relatório; não há método genérico de escrita.
  Em `history/providerClients.ts`: `getText` (baixar CSV) e `getPayment(id)`, que devolve `null` no 404.
- `reportCsv.ts`: lê o CSV pelos nomes das colunas. Exportar `splitCsvLine` de `src/modules/integrations/reconciliationEngine.ts`.
- `reportMapper.ts`: linha do relatório → linha do extrato (tabela abaixo), com `maskDocuments`.
- `reportRunner.ts` e `reportDeps.ts`: iniciar e avançar, reaproveitando `resumeRun`, `finishRun`, `runningMessage`, `toPublicRun`, `upsertPayment`,
  `planTransactionsForEvent`, `mapMercadoPagoPayment` e `SupabaseStatementStore`.
- `server/integrations/history/historyService.ts`: encaminhar `mercadopago` + `statement`.
- `server/integrations/history/historyRunner.ts`: `cursor.report`, `PublicRun.waiting` e partes conforme a origem (hoje o total é sempre mensal).
- `src/modules/integrations/historyPeriod.ts`: `buildDayWindows(start, end, 60)`. Doze meses viram 7 relatórios, em vez de 13 mensais.

### Tela
- `IntegrationsHubView.tsx`: "Importar movimentações" na conexão Mercado Pago com chave.
- `components/HistoryImportModal.tsx`: texto próprio (pede um relatório; não movimenta dinheiro); estado "preparando", com nova consulta a cada 15 s;
  aviso de arquivo na conta escolhida (CA12); totais por mês ao terminar, para conferir (CA1).
- `types.ts`: `HistoryImportRun.waiting`.
- Estorno de recebimento conhecido (hoje só Asaas): `fetchRefundableCharges` (`integrationsApi.ts`) e a decisão de estorno (`reconciliationPlan.ts`,
  `ReconciliationView.tsx`) passam a tirar a origem do começo da `line_key`.
- `docs/architecture.md`: seção do extrato do Mercado Pago.

### Como cada linha é tratada
| No relatório | Tipo no sistema | Destino |
|---|---|---|
| `payment`, entrada, recebimento confirmado desta conta | Recebimento de cobrança | Sozinha |
| `payment`, saída | Compra (ou Pix enviado, conforme o P1) | Fila |
| `refund`, `chargeback`, `dispute` | Estorno ou chargeback | Ligada se o estorno já existe; senão, fila |
| `payout` | Transferência | Fila |
| `fee-release_in_advance` | Antecipação | Sozinha, despesa financeira 8.2 (como na 009) |
| `asset_management_gain/loss` | Rendimento | Fila |
| `credit_payment` | Empréstimo | Fila |
| `reserve_for_*`, restrições | Outros | Fila |
| Qualquer outro | Pela descrição, senão Outros | Fila |

`initial_available_balance` e `total` não viram linha.

- **Uma linha por movimentação, com o valor líquido.** No recebimento ela é ligada à receita cheia (`GROSS_AMOUNT`) e à taxa 2.2 (bruto − líquido).
  Se já existirem (aviso ou histórico), são ligadas e a taxa é ajustada ao extrato. Se a conta não fechar, a linha fica na fila.
- **Chave anti-repetição:** `mercadopago:{SOURCE_ID}:{DESCRIPTION}:{data}:{centavos}`, com `:2`, `:3` para linhas idênticas no mesmo dia.
  Só `SOURCE_ID` não basta: pagamento, estorno, bloqueio e parcelas o repetem.
- **Datas:** convertidas para o dia de São Paulo.
- **Saldo:** o da última linha vira o saldo do banco; o da véspera da data de início é calculado como na 009.

## Banco de dados
Nenhuma migration.

## Contratos (API / tipos)
- Rotas: as mesmas de `historyRoutes.ts`, com `kind: 'statement'`. Nenhuma rota nova.
- `RunCursor.report?: { requestedAt: string; id?: string; fileName?: string }`.
- `PublicRun.waiting: boolean` (relatório pedido e ainda não pronto).
- Passo: sem relatório pedido → pede e devolve `waiting`; pronto → baixa e processa 25 linhas; passados 30 minutos sem ficar pronto → `failed` com mensagem
  e "Retomar" pede de novo.
- Colunas pedidas: `DATE`, `SOURCE_ID`, `RECORD_TYPE`, `DESCRIPTION`, `NET_CREDIT_AMOUNT`, `NET_DEBIT_AMOUNT`, `GROSS_AMOUNT`, as de taxa e imposto,
  `BALANCE_AMOUNT`, `PAYMENT_METHOD`, `PAYMENT_METHOD_TYPE`. **Não** pedir a conta bancária de destino (`PAYOUT_BANK_ACCOUNT_NUMBER`).

## Riscos e mitigação
- **O relatório não trazer compras ou o passado:** é o portão; nada da etapa 3 é escrito antes.
- **A configuração de relatório é uma só na conta, e pode ser a mesma do painel:** ler antes; se já existir, só **acrescentar** colunas e ligar
  `compensate_detail` (esconde bloqueios que se anulam). Nunca mexer em frequência nem ligar agendamento. A configuração anterior é anotada antes da mudança.
- **Contagem diferente do aplicativo** por causa dos bloqueios escondidos: conferido no P3.
- **Demora:** vários relatórios em sequência; a tela permite sair e retomar.
- **Spec 014 mexe nos mesmos arquivos** (`reconciliationPlan.ts`, `ReconciliationView.tsx`): quem entrar depois atualiza a partir da `dev`.
- **Aviso automático passa a depender de uma consulta a mais:** `identifyAccount` já tem alternativa pelo sufixo da chave.

## Rollback
Reverter o merge; não há banco a desfazer. Importações já feitas saem por "Desfazer importação". No Mercado Pago ficam a configuração e os relatórios gerados,
sem efeito sobre dinheiro e sem agendamento; a configuração anterior pode ser reposta.

## Estratégia de teste
Automáticos (`npm test`, registrados em `scripts/run-tests.ts`), com respostas e CSV **fictícios** que imitam o formato visto no portão:

| Critério | Teste automático | No cfo |
|---|---|---|
| CA1 | `reportCsv`, `reportMapper`: uma linha por movimentação, somas em centavos | Comparar um mês com o aplicativo |
| CA2 | passo repetido e períodos sobrepostos: 0 linhas e 0 lançamentos | Reimportar |
| CA3, CA4 | ligação com receita e taxa já lançadas; receita criada; aviso e histórico depois não duplicam | Conferir na Conciliação e na DRE |
| CA5 | compra, Pix e transferência ficam na fila | Conferir a fila |
| CA6 | saldo do banco e da véspera | Fila vazia, diferença R$ 0,00 |
| CA7 | linhas antes da data de início | Resumo da importação |
| CA8 | o cliente só chama os endereços listados; chave recusada, relatório demorado ou com erro, retomada | Importação real |
| CA9 | máscara de documentos; erros só com `SOURCE_ID`; colunas sensíveis ignoradas | Conferir textos gravados |
| CA10 | suítes `mercadoPagoReport*.test.ts` | — |
| CA11 | `module6Server.test.ts`: compra e estorno de compra são ignorados; recebimento segue igual | — |
| CA12 | — | Importar com um arquivo na mesma conta e período |
| CA13 | já coberto por `importUndo.test.ts` | Desfazer uma importação |
