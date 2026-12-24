# Plan 008 — Importação completa das operações financeiras

- **Status:** concluído
- **Spec:** `specs/008-importacao-completa-operacoes/spec.md` (aprovada em 2026-12-24)
- **Criado em:** 2026-12-24
- **Aprovado em:** 2026-12-24

## Abordagem
Evoluir a Conciliação Bancária para o modelo de duas camadas. A 008 entrega o motor e a tela funcionando com **arquivos** (OFX/CSV/PDF), então já é utilizável;
as specs 009 (Asaas), 010 (particularidades de C6 e Sicoob) e 011 (Mercado Pago) só acrescentam fontes à mesma camada.

- **Camada de extrato:** `reconciliation_items` (já guarda a linha como veio), com tipo de operação e chave anti-duplicidade. Descartado: tabela nova, que exigiria migrar o que existe.
- **Ligações:** tabela nova linha ↔ lançamentos (várias por linha).
- **Decisão sobre uma linha:** uma função no banco grava lançamentos, ligações e a resolução **numa só transação**. Descartado: várias chamadas do navegador, que podem parar no meio e duplicar.
- **Regras:** tabela própria; só regra criada pelo titular age sozinha. Casamento por valor e data continua pedindo confirmação (1 clique ou em lote).

### Como cada caso vira lançamento (sem mudar o formato de `transactions`)
| Caso | Lançamentos | DRE |
|---|---|---|
| Transferência entre contas (inclusive de empresas diferentes), aporte, empréstimo entre empresas | 1 transferência | fora |
| Empresa A paga despesa da empresa B | transferência A→B + despesa na conta de B (B fica zerada) | despesa em B |
| Pró-labore; participação nos lucros a funcionários | despesa em 4.1 | dentro |
| Distribuição de lucros a sócios | despesa em **7.3** (categoria nova, movimentação financeira) | fora |
| Empréstimo recebido | receita em 7.2 | fora |
| Parcela de empréstimo | principal em 7.2 + juros em 8.2 (baixa da parcela em `debt_installments`) | só juros |
| Aplicação, resgate, garantia do cartão | transferência | fora |
| Rendimento | receita em 8.1 | dentro |
| Fatura do cartão | N despesas pagas na conta do cartão, uma por categoria | dentro |
| Pagamento da fatura ou desconto da garantia | transferência para o cartão | fora |

A DRE já filtra por conta e já exclui transferências e o grupo de movimentação financeira (`healthEngine.ts`, `aggregateDreForWindow`), por isso a tabela não pede mudança no cálculo.

## Arquivos afetados
- `src/modules/integrations/operationTypes.ts` (novo): lista única de tipos, sugestão a partir do sinal e do texto, ações permitidas por tipo (CA1).
- `src/modules/integrations/reconciliationPlan.ts` (novo, funções puras): transforma a decisão em lançamentos (tabela acima); chave anti-duplicidade; aplicação de regras; corte pela data de início; diferença de saldo.
- `src/modules/integrations/reconciliationEngine.ts`: ler o saldo do OFX (`LEDGERBAL`); casar uma linha com a **soma** de lançamentos em aberto, só como sugestão.
- `src/modules/integrations/integrationsApi.ts`: `saveStatementImport` (chave, tipo, regra, saldo, corte); confirmar/criar/ignorar passam a chamar a função do banco.
- `src/modules/integrations/ReconciliationView.tsx` + `components/`: fila de revisão por conta (todas as importações), painel "saldo do sistema × saldo do banco", ações Transferência (escolher conta), Despesa de outra empresa, Parcela de empréstimo, Fatura do cartão, "salvar como regra", lista de regras.
- `src/modules/core/repository.ts`: carregar `transactions` em páginas de 1.000 (CA10); **criar** `updateTransaction` (categoria, competência, descrição), que hoje não existe e a spec exige para corrigir a competência; categoria 7.3 na árvore padrão.
- `src/modules/core/views/CashFlowView.tsx`: ação "Editar" no lançamento.
- `server/`: conferir leituras de `transactions` usadas em totais (`mcpHandler.ts`, rotas do CFO, alertas) e paginar onde houver o mesmo limite.
- `docs/architecture.md`: descrever as duas camadas.
- Reaproveitar: `matchStatementLines`, `signedAmountForAccount` (já casa a segunda ponta de uma transferência), `payDebtInstallment` (regra principal/juros), `upsertPayment` e `external_*` (usados pela 009).

## Banco de dados
`supabase/migrations/0010_extrato_duas_camadas.sql`, só aditiva e idempotente. A spec 005 havia reservado `0010`; passa a usar `0011`.

- `reconciliation_items`: `operation_type TEXT`, `line_key TEXT`; índice único parcial `(tenant_id, account_id, line_key)`.
- `bank_statement_imports`: `source_balance NUMERIC(14,2)`, `source_balance_date DATE`.
- `statement_line_links` (nova): `tenant_id`, `item_id`, `transaction_id`, `account_id`, `origin` (`linked` | `created`); único `(tenant_id, account_id, transaction_id)`; preenchida a partir das linhas já resolvidas.
- `statement_rules` (nova): `tenant_id`, `account_id` opcional, `direction`, `match_text`, `operation_type`, `category_id`, `other_account_id`, `is_active`.
- Categoria 7.3 "Distribuição de Lucros" nas empresas existentes e na função de semeadura.
- Função `resolve_statement_line(item_id, actions jsonb)`, `SECURITY INVOKER` (a RLS continua valendo), que trava a linha e recusa se já estiver resolvida.
- Tabelas novas: RLS **e** FORCE RLS, política por tenant, gatilho de integridade do tenant, `GRANT` só das colunas usadas.

**O usuário autoriza/aplica no SQL Editor antes do merge do código.** Antes, ela é testada num Postgres descartável.

## Contratos (tipos)
- `OperationType`: `charge_receipt | fee | refund | transfer | bill_payment | pix_sent | withdrawal | purchase | account_fee | advance | loan | investment | yield | other`.
- `LineAction`: `link | create | transfer | pay_for_company | debt_installment | ignore`, cada uma com seus campos.
- `resolve_statement_line` devolve os ids ligados. Nenhuma rota nova no servidor.

## Riscos e mitigação
- **Banco único para dev e produção:** migration aditiva; testes com contas "ZZ Teste".
- **Chave anti-duplicidade sem identificador:** conta + data + valor + descrição normalizada + ordem da repetição no arquivo. Se o banco mudar o texto entre exportações, a linha reaparece na fila, onde o casamento sugere o lançamento existente. Nada é criado sozinho sem regra.
- **Regra criando lançamento errado:** regra só nasce de ação explícita, pode ser desativada e o que ela criou fica marcado na linha.
- **Privacidade:** descrições de extrato contêm nomes. Ficam no banco com RLS; `aiContextBuilder.ts` já trata a descrição como termo sensível. Teste específico (CA11).
- **Saldo que não bate com linhas anteriores ao sistema:** só entram linhas a partir da data de início de cada conta; a tela mostra quantas ficaram de fora.
- **Entrega grande:** tarefas em fatias utilizáveis (paginação e edição → extrato e transferência → demais casos → regras).

## Rollback
Código: reverter o merge; a tela antiga ignora as colunas e tabelas novas. Banco: `DROP` da função, das duas tabelas e das quatro colunas (bloco comentado no fim da migration).
A categoria 7.3 pode ficar. Lançamentos criados são lançamentos comuns e continuam válidos.

## Estratégia de teste
Automatizados (`npm test`), sobre as funções puras:
- CA1 lista de tipos; CA2 cobrança e manual não duplicam; CA3 reimportação e períodos sobrepostos; CA4 transferência e segunda ponta; CA5 pendente fora da DRE;
- CA6, CA7 e CA8 montam os lançamentos e passam pelo cálculo real da DRE e do saldo; CA9 diferença zero; CA10 paginação com mais de 1.000; CA11 nomes do extrato não saem no contexto de IA.

Banco (Postgres descartável): migration duas vezes; RLS entre dois tenants; chamada repetida de `resolve_statement_line`.

No cfo, com contas "ZZ Teste" apagadas ao final: importar OFX, transferência entre duas contas, fatura, parcela, reimportar. O usuário confere depois o saldo de uma conta real.
