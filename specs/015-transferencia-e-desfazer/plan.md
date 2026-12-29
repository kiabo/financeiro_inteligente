# Plan 015 — Dinheiro transferido não vira receita; desfazer reconhece o que a importação criou

- **Status:** concluído
- **Spec:** `specs/015-transferencia-e-desfazer/spec.md` (aprovada em 2026-12-29)
- **Criado em:** 2026-12-29
- **Aprovado em:** 2026-12-29

## Abordagem

### 1. Dinheiro transferido
A regra que o extrato já usa (`mapper.ts`) vira uma função única, `isMercadoPagoTransferIn`, usada pelos três caminhos:
aviso automático, "Importar histórico" e extrato. É transferência quando o dinheiro vem de outro banco (`money_inflows`),
quando quem paga é a própria conta, ou quando a operação é `money_transfer` ou `account_fund`.
No aviso e no histórico o evento vira `ignored`, com o motivo "dinheiro transferido para a conta, não é venda; entra por Importar movimentações".
Vale para qualquer situação do pagamento (pendente, aprovado, estornado).

### 2. Desfazer
A importação passa a **anotar os lançamentos que criou**, numa coluna nova de `bank_statement_imports`.
O desfazer considera criado o que estiver nessa lista **ou** numa ligação com `origin = 'created'`.

Descartado:
- Marcar a ligação como "criada" em `resolve_statement_line`: não cobre a venda a receber do Asaas, criada a partir da linha da taxa e sem linha própria.
- Deduzir pela data de criação do lançamento: uma venda chegada pelo aviso automático poderia ser apagada como se fosse da importação.

## Arquivos afetados
- `server/integrations/webhooks/adapters/mercadopago.ts` — `isMercadoPagoTransferIn` e o motivo; o `resolve` ignora a transferência.
- `server/integrations/history/mappers.ts` — `mapMercadoPagoPayment` ignora a transferência.
- `server/integrations/mercadopago/mapper.ts` — passa a usar a mesma função (sem mudar o comportamento).
- `server/integrations/history/statementRunner.ts` (Asaas, `ensureCharge`) e `server/integrations/mercadopago/statementRunner.ts` (`createSale`) —
  quando `upsertPayment` devolve `created`, anotam os ids na importação.
- `server/integrations/history/statementStore.ts` e a interface `StatementStore` — novo `recordCreated(tenantId, importId, ids)`.
- `src/modules/integrations/integrationsApi.ts` (`fetchImportUndoData`) — lê a lista e os lançamentos dela, mesmo os sem linha.
- `src/modules/integrations/importUndo.ts` (`planImportUndo`) — junta a lista às ligações `created`.
- `supabase/migrations/0016_desfazer_lancamentos_criados.sql` — novo.
- `docs/architecture.md`, `specs/README.md`.
- A janela "Desfazer importação" não muda.

## Banco de dados
Migration `0016`, só aditiva e idempotente:
1. `ALTER TABLE bank_statement_imports ADD COLUMN IF NOT EXISTS created_transaction_ids UUID[] NOT NULL DEFAULT '{}'`.
2. `CREATE OR REPLACE FUNCTION undo_statement_import` (corpo da `0015`; o conjunto de criados passa a incluir a lista).
   Continua `SECURITY INVOKER`: a RLS de quem chama vale, e um id de outro titular na lista não é alcançado.

Sem tabela nova, sem política nova. **Aplicar antes de publicar** (o agente aplica pelo navegador, depois de testar num Postgres descartável, como já autorizado).

## Contratos (API / tipos)
- `StatementStore.recordCreated(tenantId: string, importId: string, ids: string[]): Promise<void>` — acrescenta sem repetir.
- `planImportUndo` recebe `recordedIds: ReadonlySet<string>`.
- Nenhuma rota muda.

## Riscos e mitigação
- **Cliente que paga por Pix por chave deixa de virar receita na hora:** aceito na spec.
- **Venda confundida com transferência:** testes de venda por link, QR Code e maquininha; a regra é a que já classificou certo a conta real na 011.
- **Passo interrompido entre criar e anotar:** o lançamento aparece como "já existia" (erra para o lado de não apagar).
- **Importar numa conta de teste pode mover uma venda real para ela** (o extrato manda na conta). Antes de verificar, conferir no banco se já há
  lançamentos do Asaas ou do Mercado Pago no período; se houver, não importar esse período na conta de teste.
- **h-cfo e cfo usam o mesmo banco:** a migration não muda o comportamento do código atual (lista vazia).

## Rollback
Reverter o código. A coluna e a função novas podem ficar: com o código antigo a lista segue vazia e o desfazer se comporta como hoje.
Para remover: reaplicar a função da `0015` e `ALTER TABLE bank_statement_imports DROP COLUMN created_transaction_ids`.

## Estratégia de teste
| CA | Teste automático (`npm test`) | No cfo |
|---|---|---|
| 1 | aviso de transferência vira `ignored`, com o motivo | só teste |
| 2 | histórico não cria lançamento para transferência | "Importar histórico" numa conta "ZZ Teste" |
| 3 | venda continua virando receita e taxa nos dois caminhos | o mesmo "Importar histórico" |
| 4, 5 | `planImportUndo` com lista; SQL da função num Postgres descartável | importar e desfazer no Mercado Pago |
| 6 | importar, desfazer e importar de novo cria uma vez | idem |
| 7 | os dois `runner` anotam só o que criaram (inclusive a venda a receber do Asaas) | Asaas só se não houver venda real no período |
| 8 | os itens acima | |

Ao final, apagar a conta de teste e conferir no banco que nada dela sobrou.
