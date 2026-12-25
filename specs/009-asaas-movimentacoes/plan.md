# Plan 009 — Asaas: movimentações da conta

- **Status:** em-andamento
- **Spec:** `specs/009-asaas-movimentacoes/spec.md` (aprovado em 2026-12-25)
- **Criado em:** 2026-12-25
- **Aprovado em:** 2026-12-25
- **Ajustes após a conferência da conta real (T01):** aprovados em 2026-12-25 (taxa da cobrança, favorecido e Visão Geral). Na T02, a categoria da antecipação passou de 7.4 (já usada) para **7.5**.

## Abordagem
O **servidor** lê o extrato (`GET /v3/financialTransactions`), grava as linhas na camada de extrato da spec 008 e resolve o que é certo.
Só ele tem a chave do Asaas. Reaproveita o executor em lotes da 004 (mesma tabela `import_runs`, mesmo protocolo `start`/`step`/`cancel`, mesma janela de progresso).

- **Cobranças têm uma fonte só.** Para uma linha com `paymentId`, o servidor garante a cobrança com `upsertPayment` (receita + taxa, com a chave `asaas/paymentId/papel` da 004)
  e depois liga a linha ao lançamento. Assim webhook, "Importar histórico" e extrato nunca duplicam, em qualquer ordem.
- **A ligação usa a função `resolve_statement_line`** (0010), que grava tudo numa transação. Passa a ser chamada também pelo servidor.
- **Regras do titular** continuam no navegador: ao terminar a execução, a tela aplica `planRuleActions` às linhas pendentes daquela importação.

Alternativas descartadas: o navegador resolver as linhas (ele não grava a chave anti-duplicidade nem consulta o Asaas); gerar um OFX a partir da API (perde os ids da cobrança e da transferência).

### O que acontece com cada linha
Um passo processa **uma página de 25 linhas** (cada linha pode exigir uma ou duas consultas extras, a 4 por segundo).

| Tipo do Asaas | Tipo da 008 | Ação automática |
|---|---|---|
| `PAYMENT_RECEIVED`, `PAYMENT_DUNNING_RECEIVED` | recebimento | liga à receita da cobrança e marca paga; cria a cobrança se faltar |
| `PAYMENT_FEE` | taxa | **o valor é o da linha**: liga à taxa da cobrança (ajustando o valor) ou a cria com a chave da cobrança; segunda taxa da mesma cobrança vira despesa própria |
| Demais `*_FEE` de saída (transferência, Pix, boleto, notificações, nota fiscal, cartão, IOF, mensalidade) | taxa ou tarifa | despesa paga na categoria 2.2 |
| `RECEIVABLE_ANTICIPATION_GROSS_CREDIT` / `_DEBIT` | antecipação | receita / despesa na categoria nova 7.5 (fora da DRE) |
| `RECEIVABLE_ANTICIPATION_FEE` | taxa | despesa na categoria 8.2 |
| `TRANSFER` (inclui Pix enviado) | transferência ou Pix | fila, com o favorecido |
| `BILL_PAYMENT` | pagamento de conta | fila, com o emissor |
| `ASAAS_CARD_TRANSACTION` e saque no cartão | compra ou saque | fila |
| `PAYMENT_REVERSAL`, `CHARGEBACK` com cobrança conhecida | estorno | fila, com o lançamento de estorno pré-preenchido |
| Qualquer outro, inclusive desconhecido | Outros | fila |

O mapeamento fica numa lista explícita (não por sufixo), com teste. Estornos de taxa (`*_REVERSAL`, `*_REFUND`) vão para a fila.

**Quando uma linha certa fica na fila mesmo assim:**
- há um lançamento **digitado à mão**, sem chave externa e não ligado, na mesma conta, com o mesmo valor e até 3 dias de diferença (regra 2 da 008): a tela sugere a ligação;
- a receita da cobrança está cancelada, a categoria não existe na empresa ou a consulta da cobrança falhou.

**Cobrança já lançada em outra conta** (webhook ou histórico apontando para outra): se o lançamento ainda não está ligado a nenhuma linha, passa para a conta do extrato, que é a fonte da verdade do caixa.

**A taxa vem do extrato, não de `value − netValue`.** Em cobrança antecipada (quase todas nesta conta), o Asaas devolve `netValue` igual a `value`, mas o extrato traz a `PAYMENT_FEE`.
Nas não antecipadas as duas contas coincidem, e a notificação nunca está dentro do `netValue`, então nada é contado duas vezes.

**Repetição e retomada:** `line_key = asaas:{id da movimentação}`. A resolução automática só vale para linhas da **própria execução**; reimportar não mexe em linha que já existia (mesmo que o titular a tenha reaberto).

**Saldo:** o `balance` da última linha vira o saldo informado pela fonte; `balance − value` da primeira linha a partir da data de início vira o saldo na véspera (só se o período começar antes ou na data de início).

## Arquivos afetados
- `server/integrations/history/providerClients.ts` — `AsaasClient`: `listStatement`, `getPayment`, `getCustomer` (só `GET`).
- `server/integrations/history/asaasStatementMapper.ts` (novo) — tipo do Asaas → tipo da 008 e ação; puro.
- `server/integrations/history/statementRunner.ts` (novo) — passo da importação do extrato; reutiliza `ProviderError`, `toPublicRun`, `buildMonthlyWindows`.
- `server/integrations/history/statementStore.ts` (novo) — Supabase (service role, sempre filtrando por `tenant_id`): linhas, ligações, categorias, chamada de `resolve_statement_line`.
- `server/integrations/history/historyService.ts`, `historyStores.ts`, `historyRoutes.ts` — `kind` na criação e escolha do executor no `step`.
- `src/modules/integrations/components/HistoryImportModal.tsx`, `IntegrationsHubView.tsx` — ação "Importar movimentações" (só Asaas), resumo com os cinco números.
- `src/modules/integrations/integrationsApi.ts` — extrair a aplicação de regras de `importStatement` para servir também às linhas já gravadas.
- `src/modules/integrations/ReconciliationView.tsx`, `reconciliationPlan.ts` — favorecido na linha e levado ao lançamento criado; sugestão de estorno; saldo na véspera; texto "arquivos OFX" atualizado.
- `src/modules/core/repository.ts` — nas empresas, a categoria 7.5 fica fora do Resultado e a baixa da antecipação abate das Entradas.
- `src/modules/core/types.ts`, `server/integrations/backupService.ts` (conferir colunas novas), `scripts/run-tests.ts`, `docs/architecture.md`.
- Reaproveitar: `upsertPayment`, `planTransactionsForEvent`, `mapAsaasPayment` (`history/`), `splitByStartDate` e `selectNewLines` (`statementLines.ts`), `validateHistoryPeriod` (`historyPeriod.ts`), `OPERATION_TYPES`.

## Banco de dados
`supabase/migrations/0012_extrato_asaas.sql`, só aditiva, **aplicada pelo usuário antes de publicar o código** (a migration da spec 005 passa a `0013`):

1. `import_runs`: `kind TEXT NOT NULL DEFAULT 'payments'` (`payments` | `statement`) e `import_id UUID` (FK para `bank_statement_imports`, `ON DELETE SET NULL`); `GRANT SELECT` das duas a `authenticated`; a validação da execução passa a conferir o extrato.
2. `bank_statement_imports`: o CHECK de `file_format` passa a aceitar `api`; coluna `source_opening_balance NUMERIC(14,2)`.
3. `reconciliation_items`: `counterparty_name TEXT`, `source_type TEXT`, `payment_ref TEXT`.
4. `resolve_statement_line`: recriada aceitando `external_source`, `external_ref` e `external_role` nos itens de `create`; `GRANT EXECUTE` também para `service_role`.

A categoria **7.5 "Antecipação de Recebíveis"** (grupo de movimentação financeira) é criada pelo servidor na primeira antecipação da empresa; a função de categorias padrão não muda.
Sem tabela nova, então sem RLS nova.

Contadores de uma execução `statement`, nas colunas que já existem: `count_created` = linhas novas, `count_updated` = resolvidas sozinhas, `count_ignored` = já importadas,
`count_marked_apart` = anteriores à data de início, `count_failed` = erros. A classificar = novas − resolvidas.

## Contratos (API / tipos)
- `POST /api/integrations/connections/:id/history/start` — corpo ganha `kind: 'payments' | 'statement'` (padrão `payments`). `statement` só para Asaas. Mesma validação de conta, período e chave.
- `step`, `GET`, `cancel`, `latest` — sem mudança de rota; `PublicRun` ganha `kind` e `import_id`. Uma execução ativa por conexão, de qualquer tipo.
- `bank_statement_imports` de uma execução: `file_name = "Asaas {início} a {fim}"`, `file_format = 'api'`, `file_sha256` = hash do id da execução.
- `ReconciliationItem` ganha `counterparty_name`, `source_type`, `payment_ref`.
- Favorecido: tirado da própria descrição do extrato ("Transação via Pix com chave/QR Code para …"). Sem consulta a transferência, boleto ou Pix: a chave atual recebe `403` nelas e não precisa de mais permissão. Boleto mostra a descrição como veio.

## Riscos e mitigação
- **Ordem, datas e sinais** (conferidos na T01): `order=asc` funciona (o padrão é o inverso), o filtro de datas é inclusivo, saídas são negativas. A ação automática só vale com o sinal esperado.
- **O Asaas mudar o texto da descrição:** o favorecido fica vazio e a linha continua mostrando a descrição inteira.
- **Valor da cobrança × extrato** (juros, multa, desconto): o extrato vale; o valor do lançamento é ajustado.
- **Extrato do Asaas também importado por arquivo** na mesma conta: as linhas não se cruzam (fora de escopo). → Antes da primeira importação real, conferir se há importação OFX/CSV nessa conta.
- **Primeira importação grande** (12 meses): muitas consultas. → Começar por um mês; a cota é de 25.000 por 12 h e o `429` já é tratado com retomada.
- **Visão geral:** a antecipação é usada em quase toda cobrança. Somada como está hoje, a mesma venda apareceria duas vezes em "Entradas" (cobrança e crédito antecipado) e uma em "Saídas" (baixa).
  → Proposta: a baixa (7.5) **abate das Entradas** em vez de somar nas Saídas, e nada de 7.5 entra no Resultado.
- **Função do banco recriada:** muda uma função em uso pela conciliação. → Testar num banco descartável; os itens sem os campos novos se comportam como hoje.

## Rollback
- **Código:** reverter o merge; o anterior funciona com a migration aplicada.
- **Migration:** recriar `resolve_statement_line` a partir da 0011 (a versão atual) e remover as colunas novas (SQL no rodapé da 0012).
- **Dados de uma importação:** antes de apagar, listar os lançamentos criados por ela (`statement_line_links` com `origin = 'created'`); apagar esses lançamentos e depois a linha em `bank_statement_imports`
  (linhas e ligações saem em cascata). Lançamentos só ligados não são apagados, mas os que a importação marcou como pagos continuam pagos. Exclusão em produção só com a sua confirmação.

## Estratégia de teste
Automáticos (`npm test`), com respostas de exemplo fictícias e banco em memória:

| CA | Teste |
|---|---|
| CA1, CA13 | paginação por janelas, uma linha por movimentação, somas de entradas e saídas |
| CA2 | reimportar o mesmo período e um sobreposto: 0 linhas, 0 lançamentos |
| CA3, CA4 | cobrança já importada, cobrança ausente, webhook depois, histórico depois, cobrança em outra conta, lançamento manual parecido |
| CA5 | taxa já importada, taxa nova, duas taxas da mesma cobrança, tarifas |
| CA6 | antecipação: DRE com a receita uma vez e a taxa; saldo fecha; 7.5 fora do resultado |
| CA7, CA8 | transferência, boleto, cartão de débito e tipo desconhecido ficam pendentes; favorecido preenchido |
| CA10 | linhas anteriores à data de início |
| CA11 | só `GET`; chave recusada; falha no meio e retomada |
| CA12 | favorecido e textos fora do log e das mensagens de erro; documentos nunca gravados |

Manual no cfo (conta Asaas real, só leitura no Asaas), primeiro com um mês: CA1 (contagem e somas contra o painel do Asaas, conferidas por você), CA2, CA3, CA5, CA7, CA9, CA11 (tela) e CA12 (Auditoria de Privacidade).
CA6 só com teste automático se não houver antecipação no período.
