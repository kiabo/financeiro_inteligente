# Plan 011 — Mercado Pago: movimentações da conta

- **Status:** concluído
- **Spec:** `specs/011-mercado-pago-movimentacoes/spec.md` (aprovada em 2026-12-28)
- **Criado em:** 2026-12-28
- **Aprovado em:** 2026-12-28

## Abordagem
Revisto em 2026-12-29: a fonte é a **consulta de pagamentos** (`GET /v1/payments/search`), escolhida pelo usuário depois do portão. O relatório de liberações
foi testado, é completo, mas demora de minutos a mais de uma hora.

1. **Corrigir o aviso automático** (CA11): publicado.
2. **Portão** com o relatório real: feito; o resultado fica abaixo para o caso de um dia voltarmos a ele.
3. **Importação** pela consulta, no mesmo caminho do Asaas (009) e do Sicoob (010): execução em passos, uma linha por movimentação, chave anti-repetição, fila e regras.

**Sem migration.**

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

### Servidor
- `server/integrations/history/providerClients.ts`: no `MercadoPagoClient`, `searchUpdated` (`range=date_last_updated`) e `getPayment`. Só `GET`.
- Pasta nova `server/integrations/mercadopago/`: `mapper.ts` (pagamento → linhas, sem documento, e-mail nem id de pessoa), `statementRunner.ts` e `deps.ts`.
- `history/historyService.ts`: encaminhar `mercadopago` + `statement`.

### Tela
- `IntegrationsHubView.tsx`: "Importar movimentações" na conexão Mercado Pago com chave.
- `components/HistoryImportModal.tsx`: texto próprio, aviso de arquivo na conta escolhida (CA12) e totais por mês ao terminar (CA1).
- Estorno de venda conhecida: `integrationsApi.ts`, `reconciliationPlan.ts` e `ReconciliationView.tsx` tiram a origem do começo da `line_key`.
- `docs/architecture.md`.

### Como cada pagamento é tratado
| Na consulta | Data | Valor | Tipo | Destino |
|---|---|---|---|---|
| Recebido, `money_inflows`, transferência ou depósito | liberação | + líquido | Transferência | Fila (liga se a receita já existe) |
| Recebido, demais (venda) | liberação | + líquido | Recebimento de cobrança | Sozinha: receita cheia e taxa 2.2 |
| Pago com o saldo (`account_money`) | criação | − `total_paid_amount` | Compra | Fila |
| Envio (`money_transfer`) | criação | − `total_paid_amount` | Pix enviado ou Transferência | Fila |
| Pago com cartão, boleto ou dinheiro | — | — | — | Não altera o saldo: fora |
| Pago por outro meio | criação | − `total_paid_amount` | Outros | Fila |
| Estorno ou chargeback | do estorno | sinal contrário | Estorno ou chargeback | Ligada se o estorno já existe; senão, fila |

- Entram só `approved`, `in_mediation`, `refunded` e `charged_back`. Recebimento ainda não liberado fica fora (é "a receber").
- **Chave anti-repetição:** `mercadopago:{id}` e, no estorno, `mercadopago:{id}:refund:{id do estorno}`.
- **Janelas:** meses do período sobre a data da última atualização; a última vai até hoje. Assim entra o que foi criado, liberado ou estornado no período.
- **Sem saldo do banco:** a tela mostra só o saldo do sistema.

## Banco de dados
Nenhuma migration.

## Contratos (API / tipos)
As mesmas rotas de `historyRoutes.ts`, com `kind: 'statement'`. Nenhum tipo novo.

## Riscos e mitigação
- **A consulta não traz tudo** (visto: Pix pago por QR; não testados: saque, rendimento, bloqueio): aceito pelo usuário; a tela diz para comparar o saldo com o aplicativo.
- **Separar venda de transferência:** pelo `point_of_interaction`; na dúvida (`money_inflows`), fila, nunca receita.
- **Estorno:** a conta não tem nenhum; o formato vem da documentação e só é coberto por teste.
- **"Importar histórico" e o aviso automático** continuam tratando dinheiro recebido de outro banco como receita (comportamento anterior, fora desta spec): avisar o usuário.
- **Spec 014 mexe nos mesmos arquivos:** quem entrar depois atualiza a partir da `dev`.

## Rollback
Reverter o merge; não há banco a desfazer. Importações já feitas saem por "Desfazer importação".

## Estratégia de teste
Automáticos com respostas fictícias no formato visto (`mercadoPagoStatement*.test.ts`), mais uma conferência só de leitura, com dados reais, dos totais por mês
contra o extrato do painel antes de publicar. CA11 em `module6Server.test.ts`; CA13 já coberto por `importUndo.test.ts`; CA12 no cfo.
