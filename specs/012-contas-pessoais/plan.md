# Plan 012 — Contas pessoais separadas das empresas

- **Status:** em-andamento
- **Spec:** `specs/012-contas-pessoais/spec.md` (aprovado em 2026-12-24)
- **Criado em:** 2026-12-24
- **Aprovado em:** 2026-12-24

## Abordagem

O perfil Pessoal é **uma linha de `companies` com `kind = 'personal'`** e CPF no lugar do CNPJ. Assim contas, cartão, empréstimos, categorias, lançamentos,
conciliação, cofre e RLS (tudo já ligado a `company_id`) funcionam sem duplicar nada. A separação é feita por **uma função pura** (`splitWorkspace`), usada no
navegador (antes de entregar os dados às telas) e no servidor (MCP, e-mail, WhatsApp, agenda). DRE, saúde e totais continuam com o mesmo cálculo: só deixam de receber o Pessoal.

Os movimentos entre os dois lados são **lançamentos espelhados**: cada lado tem os seus, ligados por `cross_movement_id`. O banco apaga e corrige o conjunto junto.

Descartados:
- Tabelas próprias para o Pessoal: duplicaria contas, lançamentos, dívidas e conciliação.
- Transferência única ligando conta pessoal e conta de empresa: faria um lançamento pertencer aos dois lados e furaria a separação.
- Filtrar tela por tela: um esquecimento mistura os dados.

### Telas em cada visão

Um seletor **Empresas | Pessoal** no topo, lembrado no navegador.

| Visão Pessoal mostra | Visão Pessoal esconde |
|---|---|
| Visão Geral, Fluxo & Lançamentos, Dívidas & Impostos, Conciliação, CFO Virtual, Minhas contas (com categorias) | Saúde Financeira, DRE, Projetos, Produtos & Serviços, Integrações & Webhooks, Alertas/Agenda/Backup, Servidor MCP, Cofre, Segurança, lançamento por foto |

Cofre, Segurança e Alertas/Backup continuam acessíveis na visão Empresas. O backup cifrado segue incluindo tudo, inclusive o Pessoal (é cópia de segurança, não resumo).
A foto de recibo fica de fora porque o texto lido vai à IA e pode conter CPF e nomes.

### Movimentos entre os lados

| Movimento | Empresa | Pessoal |
|---|---|---|
| Pró-labore | despesa 4.1 | renda 1.1 |
| Distribuição de lucros | saída 7.3 (fora da DRE) | renda 1.2 |
| Aporte / empréstimo do titular | entrada 7.4 (fora da DRE) | saída 7.4 (fora do resultado) |
| Devolução do aporte / empréstimo | saída 7.4 | entrada 7.4 |
| Empresa paga conta pessoal (pró-labore ou distribuição) | despesa 4.1 ou saída 7.3 | renda 1.1 ou 1.2 **e** despesa na categoria escolhida |
| Titular paga despesa da empresa (aporte ou empréstimo) | entrada 7.4 **e** despesa na categoria escolhida | saída 7.4 |

Nos dois últimos, o lado cujo banco não se moveu recebe duas pontas que se anulam, marcadas `off_statement` para nunca serem sugeridas no extrato daquela conta
(mesma ideia do "Despesa paga por outra empresa" da spec 008).

A declaração pode ser feita em dois lugares, com a mesma função (`buildCrossMovement`):
1. botão "Movimento empresa ↔ Pessoal" em Fluxo & Lançamentos, nas duas visões;
2. revisão de uma linha do extrato, de qualquer um dos lados.

**Sem duplicar na importação (CA4):** o outro lado já nasce como lançamento pago na conta certa; ao importar o extrato dele, o casamento existente sugere **ligar**, não criar.

**Corrigir e excluir (CA3):** excluir uma ponta exclui todas. Mudar valor, competência ou situação em uma ponta atualiza as outras. A data de pagamento **não** é
propagada entre contas de banco diferentes (cada extrato tem a sua), só para as pontas `off_statement`. Trocar o tipo do movimento ou a categoria é excluir e declarar de novo.

## Arquivos afetados

**Novos**
- `src/modules/core/workspaceSpace.ts`: `splitWorkspace(snapshot, 'business' | 'personal')` filtra empresas, grupos, contas, categorias, produtos, projetos, previsões, lançamentos, dívidas, parcelas, impostos e análises. O cofre (lista de termos proibidos) fica inteiro.
- `src/modules/core/crossMovements.ts`: `buildCrossMovement(...)` devolve os lançamentos de cada linha da tabela; valida contas, lados e categorias.
- `src/modules/core/components/CrossMovementModal.tsx`: declaração manual.
- `src/modules/settings/PersonalSettingsView.tsx`: criar o perfil (nome e CPF), contas e **categorias** (criar, renomear, desativar). Hoje não existe edição de categorias em nenhuma tela; ela entra só no Pessoal.
- `supabase/migrations/0011_contas_pessoais.sql`, `supabase/tests/0011_test.sql`.

**Alterados**
- `src/App.tsx`: estado da visão; telas recebem o recorte; na visão Pessoal o contexto é o perfil ou uma conta dele; seções escondidas voltam para a Visão Geral. A ponte MCP e a análise automática diária usam **sempre** o recorte Empresas.
- `src/modules/core/components/AppShell.tsx`, `ContextSelector.tsx`: seletor de visão, menu por visão, textos sem "empresa" no Pessoal.
- `src/modules/core/repository.ts`: `createPersonalProfile`, criar/editar categorias, inserir o conjunto espelhado em um único `insert` (tudo ou nada), sandbox equivalente.
- `src/modules/core/types.ts`: `Company.kind`, `Company.cpf`, `Company.cnpj: string | null`, campos espelhados em `Transaction`.
- `src/lib/utils.ts`: `isValidCPF`, `formatCPF`.
- `OverviewView.tsx`, `CashFlowView.tsx`: no Pessoal, o resultado exclui o grupo de movimentação financeira (7.x); aviso ao excluir um lançamento espelhado; natureza "Cartão de Crédito" em vez de "Cartão Corporativo".
- `src/modules/integrations/ReconciliationView.tsx`, `reconciliationPlan.ts`: opção "Movimento com o Pessoal/Empresa" na linha (recebe também as contas e categorias do outro lado); naturezas da spec 008 só na visão Empresas; regras salvas só valem no lado em que foram criadas. Regra automática para movimento entre os lados fica para depois.
- `reconciliationEngine.ts`: `isOffStatement` passa a considerar `off_statement`.
- `src/modules/vault/anonymizer.ts`, `ai-cfo/aiContextBuilder.ts`: CPF como identificador sensível (com e sem pontuação) e na verificação de vazamento; campo `profile: 'personal'`.
- `ai-cfo/AiCfoView.tsx`, `cfoAgent.ts`, `server/aiProvider.ts`: no Pessoal, a análise é do perfil inteiro, gravada com `scope_token = 'PES_01'`, com instrução de finanças de pessoa física.
- `server/tenantData.ts`: `loadTenantWorkspace` devolve só o recorte Empresas (cobre MCP, alertas, agenda e resumos). O backup usa `selectTenantRows` e não muda.
- `server/integrations/dailyJobs.ts`: alertas de análise crítica ignoram `PES_01`.
- `server/mcpHandler.ts`: `syncTenantMcpBridge` recusa contexto que contenha `PES_01` ou `profile: 'personal'` (defesa caso o navegador erre).
- `server/integrations/ocrClassifier.ts`: recusa perfil pessoal.
- `docs/architecture.md`: descrever as duas visões.

**Reaproveitar:** `getScopedIds`, `computeAccountBalances` (`core/repository.ts`); `matchStatementLines`, `suggestSumMatches` (`reconciliationEngine.ts`);
`resolve_statement_line` (migration 0010); `payDebtInstallment` (empréstimos, usa os códigos 7.2 e 8.2); `buildAnonymizedCfoContext`; `PAID_BY_OTHER_COMPANY` como modelo.

## Banco de dados

`0011_contas_pessoais.sql`, idempotente. A spec 005 passa a usar `0012`.

1. `companies`: `kind TEXT NOT NULL DEFAULT 'business'` (`business` | `personal`), `cpf CHAR(11)`, `cnpj` deixa de ser obrigatório.
   CHECK: empresa tem CNPJ e não tem CPF; pessoal tem CPF, sem CNPJ e sem grupo. Índice único parcial: **um** perfil pessoal por login. `kind` imutável (trigger).
2. Token: o perfil recebe `PES_01` (não consome a numeração `EMP_`). O trigger do cofre guarda o CPF como identificador sensível.
3. Categorias: o trigger de criação semeia o plano pessoal quando `kind = 'personal'`:
   1 Rendas (1.1 Pró-labore e salário, 1.2 Lucros recebidos, 1.3 Outras rendas) · 2.1 Impostos · 4 Fixas (4.1 Moradia, 4.2 Saúde, 4.3 Educação) ·
   5 Dia a dia (5.1 Mercado, 5.2 Transporte, 5.3 Lazer, 5.4 Outros) · 7 Movimentação (7.1 Transferência, 7.2 Aplicação, resgate e principal, 7.4 Aporte e empréstimo à empresa) ·
   8 Financeiro (8.1 Rendimentos, 8.2 Juros e encargos).
4. Categoria `7.4 "Aporte e Empréstimo do Titular"` nas empresas existentes e nas novas (grupo `financial_movement`).
5. `transactions`: `cross_movement_id UUID`, `cross_kind TEXT` (CHECK com os tipos), `off_statement BOOLEAN NOT NULL DEFAULT FALSE`; índice por `(tenant_id, cross_movement_id)`.
6. Triggers `SECURITY INVOKER` (a RLS continua valendo): excluir uma ponta exclui as irmãs; atualizar propaga valor, competência, vencimento e situação (protegido contra recursão com `pg_trigger_depth()`).
7. Trigger que recusa transferência entre conta pessoal e conta de empresa.
8. `resolve_statement_line` recriada para gravar as três colunas novas.

RLS e GRANTs: nenhuma tabela nova. `companies`, `categories` e `transactions` não usam GRANT por coluna, então as colunas novas não exigem permissão adicional.

**Aplicação:** antes de publicar o código, com o usuário ciente. O agente testa em Postgres descartável (`supabase_stub.sql` + `0011_test.sql`) e aplica pelo
SQL Editor, como autorizado em 2026-12-24. Ela só adiciona e relaxa regras: o código em produção continua funcionando depois dela.

## Contratos (API / tipos)

Sem rota nova. Mudam `POST /api/cfo/analyze` e `/chat` (aceitam `profile` no contexto anonimizado) e `POST /api/.../ocr/classify` e `/api/mcp` (passam a recusar o Pessoal).

```ts
type CompanyKind = 'business' | 'personal';
type CrossKind = 'prolabore' | 'profit_distribution' | 'contribution' | 'owner_loan'
  | 'contribution_return' | 'loan_return' | 'company_paid_personal' | 'owner_paid_company';

interface CrossMovementInput {
  kind: CrossKind;
  amount: number;
  date: string;
  companyAccount: FinancialAccount;
  personalAccount: FinancialAccount;
  nature?: 'prolabore' | 'profit_distribution' | 'contribution' | 'owner_loan'; // nos dois "paga por"
  categoryId?: string;                                                          // categoria da despesa
  description: string;
}
```

## Riscos e mitigação

- **Vazamento do Pessoal nas empresas** (tela, IA, e-mail): filtro em um só lugar em cada ponta, mais teste que monta um workspace misto e compara DRE, saúde, saldos, contexto de IA e agenda com os do workspace só de empresas.
- **Mesmo banco em h-cfo e cfo:** o código antigo mostraria o perfil pessoal como empresa. Só criar o perfil depois de o `cfo` estar atualizado.
- **Excluir o perfil pessoal (ou uma empresa)** apaga também o outro lado dos movimentos espelhados; um pró-labore que entrou de fato no banco pessoal some junto e a linha do extrato volta para revisão. A confirmação de exclusão avisa isso, com a contagem.
- **Triggers de exclusão em cascata:** testar em banco descartável a exclusão de um lançamento, de um perfil e de uma empresa.
- **Lançamentos antigos** (pró-labore já lançado só na empresa) não ganham o lado pessoal sozinhos. Para espelhar, excluir e declarar de novo.
- **`cnpj` pode ser nulo:** o `tsc` aponta os usos; cada um é tratado.
- **Nome do titular como termo sensível:** passa a ser ocultado também nas análises das empresas. É o desejado; o nome do perfil no cofre é o nome do titular, não a palavra "Pessoal", para não mascarar textos comuns.

## Rollback

- **Antes de existir perfil pessoal:** reverter o código; a migration pode ficar (só adiciona).
- **Depois:** o código antigo misturaria o Pessoal com as empresas. Preferir corrigir para a frente. Se for preciso voltar, exportar e excluir o perfil pessoal antes (operação destrutiva, só com confirmação do usuário).
- **Banco:** remover os triggers novos, recriar `resolve_statement_line` e as funções de cofre, token e categorias da 0010/0004/0001; as colunas podem permanecer.

## Estratégia de teste

| Critério | Automatizado (`npm test`) | No cfo |
|---|---|---|
| CA1 | `isValidCPF`; criação no sandbox com categorias pessoais; SQL: CHECKs, `PES_01`, um perfil por login, plano semeado | criar o perfil, uma conta e uma categoria |
| CA2 | `splitWorkspace`: DRE, saúde, saldos e totais idênticos com e sem dados pessoais | conferir DRE e visão de todas as empresas antes e depois de um lançamento pessoal |
| CA3 | `buildCrossMovement`: cada linha da tabela (lados, categorias, soma zero onde cabe); SQL: excluir e corrigir propagam | declarar pró-labore e "empresa paga conta pessoal", corrigir e excluir |
| CA4 | casamento sugere ligar o espelhado nos dois extratos; `off_statement` nunca é sugerido | importar dois OFX de teste com o mesmo movimento |
| CA5 | `loadTenantWorkspace`, agenda, resumo semanal e ponte MCP sem nenhum termo pessoal | disparar a rotina manual e uma consulta MCP |
| CA6 | contexto pessoal sem CPF nem nomes (formatado ou não); nada pessoal no contexto das empresas; OCR recusa | gerar análise no Pessoal e conferir o contexto enviado |

Testes SQL em `supabase/tests/0011_test.sql`, incluindo isolamento entre dois logins. Verificação no cfo com dados de teste, apagados depois com confirmação do usuário.
