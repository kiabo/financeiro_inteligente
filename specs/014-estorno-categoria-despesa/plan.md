# Plan 014 — Estorno na categoria da despesa original

- **Status:** em-andamento
- **Spec:** `specs/014-estorno-categoria-despesa/spec.md` (aprovada em 2026-12-28)
- **Criado em:** 2026-12-28
- **Aprovado em:** 2026-12-29 ("aprovo o plano da spec 014")
- **Revisado em 2026-12-29:** migration renumerada de `0016` para `0017` (a `0016` é da spec 015); a restauração de backup também preenche `created_transaction_ids`.

## Abordagem

O estorno continua sendo uma **entrada** (`transaction_type = 'income'`), marcada com `is_reversal` e, se o titular
quiser, ligada à despesa por `reversal_of_id`. Saldo, extrato e conciliação não mudam porque o tipo não muda. Os
cálculos de resultado passam por uma função única que lê o estorno como **despesa de valor negativo**.

Alternativas descartadas:
- Deduzir o estorno só pela categoria (entrada + categoria de despesa): não guarda o vínculo e se perde sem categoria.
- Novo `transaction_type`: obrigaria a mexer em saldo, views, extrato e deduplicação.
- Gravar valor negativo: quebra o `CHECK (amount > 0)` e o saldo.

## Arquivos afetados

### Regra (novo)
`src/modules/core/reversal.ts`, funções puras. Não importar `repository.ts` (evita ciclo).
- `EXPENSE_GROUPS`: `tax_deduction`, `direct_cost`, `fixed_expense`, `variable_expense`, `capex`, `financial_expense`.
  Filtrar por `group_type`, não por `direction`.
- `isReversal(tx)`: entrada com `is_reversal`.
- `resultEntry(tx)`: `{ type, amount }`; no estorno devolve `{ type: 'expense', amount: -tx.amount }`.
- `reversalCategories(categories, companyId, keepId)`: folhas ativas de despesa, mais `keepId` (a atual ou a da
  despesa escolhida, mesmo desativada).
- `reversalCandidates(entry, transactions)`: saídas não canceladas da mesma empresa, com data de caixa até a do
  estorno; ordem: mesmo valor, depois mesmo favorecido, depois a mais recente.
- `validateReversal(entry, original, transactions)`: exige categoria; a despesa é da mesma empresa, não cancelada;
  soma dos estornos vinculados não cancelados (sem contar o próprio) + valor ≤ valor da despesa, em centavos.
  Devolve mensagem em pt-BR.
- `inheritFrom(original)`: `category_id`, `product_service_id`, `project_id`.

### Cálculos (usar `resultEntry`)
- `src/modules/health/healthEngine.ts`
  - `aggregateDreForWindow` e `classifyTransactionGroup`: tipo e valor de `resultEntry`; estorno sem categoria cai em
    `variable_expense`, nunca em receita.
  - `computeWinnersAndLosers`: os três acumuladores (produto, projeto, empresa).
  - Saúde Financeira, evolução mensal e CFO Virtual seguem daí.
- `src/modules/core/repository.ts` → `computePeriodMetrics`: só no trecho "dentro do período"
  (`inflows`/`outflows`). Saldo anterior e `overdueAmount` usam o valor original.
- `src/modules/projects/projectCalculator.ts` (laço de realizados, perto da linha 279): estorno pago reduz
  `realizedOutflows`; pendente já soma certo em `pendingNet`. `computeCompanyCashBeforeProject` não muda (é caixa).
- `src/modules/health/DebtsTaxesView.tsx` → `estimateTaxFromRevenue`: excluir `isReversal`.

Não mudam: `computeAccountBalances`, views SQL de saldo, `reconciliationEngine`, agenda, webhooks e importações.

### Telas
- `src/modules/core/components/EditTransactionModal.tsx`
  - Recebe `transactions` (passar em `views/CashFlowView.tsx`, perto da linha 1002).
  - Caixa "É estorno de uma despesa" só em entrada sem `cross_kind`. Ao marcar ou desmarcar, limpar a categoria.
  - Marcada: categorias de despesa e campo opcional "Despesa original"; escolher copia `inheritFrom`.
  - Salvar sem categoria é recusado. Desmarcar um estorno que tinha vínculo limpa vínculo, produto e projeto.
- `src/modules/core/transactionEdit.ts`: `TransactionEditInput` ganha `is_reversal`, `reversal_of_id`,
  `product_service_id` e `project_id` **opcionais**; `buildTransactionEdit` só os devolve quando informados.
- `src/modules/integrations/ReconciliationView.tsx`, editor `create`
  - Estado `reversal: boolean` e `reversalOfId: string`; aparece só com `item.amount > 0`.
  - Marcado: esconde "Entre empresa e sócios", usa `reversalCategories`, oferece a despesa original e
    **desabilita "Salvar como regra"**. Chamar `validateReversal` antes de gravar.
- `src/modules/integrations/reconciliationPlan.ts`: a decisão `create` aceita `reversal?: { originalId: string | null }`;
  `NewTransaction` ganha `is_reversal` e `reversal_of_id`; recusa estorno em linha de saída.
- `src/modules/core/views/CashFlowView.tsx`: identificação "Estorno" na tabela e na lista do celular (o valor segue
  com "+"). Saídas podem ficar negativas num período só com estorno.
- `src/modules/health/DreView.tsx` → `renderAmountDisplay`: em linha de dedução com total negativo, mostrar
  `+R$ …` sem a cor de despesa (hoje sairia `-R$ …`, lido como gasto). O CSV já sai com o sinal certo.

### Dados e apoio
- `src/modules/core/types.ts`: `Transaction.is_reversal?: boolean; reversal_of_id?: string | null`.
- `src/modules/core/repository.ts`: no modo demonstração, `deleteTransaction` limpa `reversal_of_id` dos estornos.
  A leitura já usa `select('*')`.
- `server/integrations/backupService.ts` → `buildRestoreSql`: preencher `is_reversal: false` e
  `off_statement: false` nas linhas de `transactions` que não tiverem o campo. Sem isso, um backup anterior à
  `0017` falha na restauração (coluna `NOT NULL` recebe nulo); o mesmo já vale hoje para `off_statement`
  e para `bank_statement_imports.created_transaction_ids` (`0016`, spec 015), que entra na mesma correção com `[]`.
- `docs/architecture.md`: parágrafo sobre o estorno.

## Banco de dados

`supabase/migrations/0017_estorno.sql`, idempotente, só acrescenta:

```sql
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS is_reversal    BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reversal_of_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL;

-- CHECK (recriar com DROP CONSTRAINT IF EXISTS)
--   NOT is_reversal OR (transaction_type = 'income' AND cross_movement_id IS NULL)
--   reversal_of_id IS NULL OR (is_reversal AND reversal_of_id <> id)
-- Índice parcial em (tenant_id, reversal_of_id) WHERE reversal_of_id IS NOT NULL
```

- Função e gatilho **novos** `validate_transaction_reversal` (não reescrever `validate_transaction_integrity`),
  `BEFORE INSERT OR UPDATE OF is_reversal, reversal_of_id, category_id, amount, status, transaction_type, company_id`:
  - com vínculo: a despesa é do mesmo `tenant_id` e empresa, é `expense`, não cancelada, e a soma não passa do valor
    dela (travar a despesa com `FOR UPDATE`). A chave estrangeira ignora RLS, por isso a conferência de tenant.
  - estorno com categoria: recusar se a categoria **existe** e não é de um dos grupos de despesa. Não exigir
    categoria no banco: excluir uma categoria a zera (`ON DELETE SET NULL`). A tela é que exige.
- `resolve_statement_line`: recriar a partir do corpo da **0012** (a mais recente), incluindo `is_reversal`
  (`COALESCE(..., FALSE)`) e `reversal_of_id` no `INSERT`; repetir `REVOKE`/`GRANT`.
- RLS e FORCE RLS já cobrem a tabela. Nenhuma migration restringe colunas de `transactions` por `GRANT`; conferir no
  teste que `authenticated` grava as duas novas.
- Rollback comentado no fim do arquivo.
- `supabase/tests/0017_test.sql`: padrões aceitos e recusados, soma acima da despesa, vínculo com outro tenant e
  outra empresa, linha do extrato com e sem os campos novos, excluir a despesa, excluir empresa e perfil que tenham
  despesa com estorno vinculado, e desfazer importação (`undo_statement_import`) que apague essa despesa.

**Aplicação:** manual, no SQL Editor do Supabase, **antes** do merge na `dev` (h-cfo e cfo usam o mesmo banco). O
usuário autorizou o agente a fazer isso pelo navegador, depois de testar num Postgres descartável local
(`docker run --rm postgres:17` com `supabase/tests/supabase_stub.sql`), rodando a migration duas vezes. O código
atual continua funcionando com ela aplicada.

## Contratos (API / tipos)

Sem rota nova. `resolve_statement_line` aceita em `create` os campos opcionais `is_reversal` e `reversal_of_id`.

## Riscos e mitigação

- **Exclusão em cascata com o vínculo** (empresa ou perfil): o `SET NULL` dispara os gatilhos de integridade durante
  a exclusão e pode recusá-la. Coberto no `0017_test.sql`; se falhar, trocar o `ON DELETE SET NULL` por limpeza em
  gatilho e atualizar este plano.
- **Cálculo esquecido** somando o estorno como receita: antes de fechar, procurar `transaction_type === 'income'` em
  `src/` e `server/` e justificar cada ponto.
- **Despesa reduzida depois** (conciliação "Ajustar valor") abaixo do que já foi estornado: não é barrado; efeito é a
  categoria ficar negativa nesse valor. Aceito.
- **Totais negativos** em gráficos e percentuais: conferir DRE, Saúde e projeto com um período que só tem estorno.

## Rollback

- Código: reverter o merge e publicar.
- Atenção: o código antigo lê um estorno já marcado como entrada com categoria de despesa e **soma na despesa**. Antes
  de reverter, listar os marcados (`SELECT id, category_id FROM transactions WHERE is_reversal`) e, com o ok do
  usuário, zerar a categoria deles (voltam a contar como hoje).
- Migration: as colunas podem ficar. Para remover: apagar gatilho e função novos, reaplicar `resolve_statement_line`
  da 0012 e só então apagar as colunas.

## Estratégia de teste

Automática (`npm test`): suíte nova `src/modules/core/__tests__/reversal.test.ts`, registrada em
`scripts/run-tests.ts`; casos de decisão em `src/modules/integrations/__tests__/extrato.test.ts`.

| CA | Automático | No cfo |
|---|---|---|
| CA1 | categorias oferecidas; validação | marcar a devolução de R$ 23,20 em 5.2 |
| CA2 | DRE: compra + estorno = 0 (caixa e competência) | total de 5.2 em dezembro, antes e depois |
| CA3 | Receita Bruta não inclui o estorno | anotar a Receita Bruta **antes** de marcar; deve cair R$ 23,20 |
| CA4 | saldo igual com e sem a marca | saldo do Sicoob em 28/12/2026: R$ 663,50 |
| CA5 | — | a linha do extrato segue "resolvida" |
| CA6 | `buildStatementActions` | conta "ZZ Teste" com extrato CSV; apagar ao final |
| CA7 | `inheritFrom` e ordem das candidatas | escolher a despesa na edição e na conciliação |
| CA8 | soma acima da despesa | tentar estornar duas vezes na conta "ZZ Teste" |
| CA9 | entrada comum: mesmas categorias e totais | abrir uma entrada comum |
| CA10 | rankings, projeto e base de imposto | — |
| CA11 | `computePeriodMetrics` | cartões antes e depois |

## Entrega

Branch `feat/014-estorno-categoria-despesa` saindo da `dev`. Ordem: migration testada → código e testes → aplicar a
`0017` → PR para `dev` → promover para `main` (com `tsc`, testes e build passando) → `/sdd-verify` no cfo.
