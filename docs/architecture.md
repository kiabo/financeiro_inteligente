# Arquitetura (estado atual)

## Mapa de pastas
| Caminho | Conteúdo |
|---|---|
| `src/App.tsx` | Sessão, workspace e seção ativa (`activeSection`, sem roteador) |
| `src/modules/core/` | `repository.ts` (acesso ao Supabase), `supabase.ts`, `apiClient.ts`, `AppShell`, visão geral e fluxo de caixa, PWA |
| `src/modules/auth/` | Login (senha, Google) e TOTP |
| `src/modules/health/` | Saúde financeira, DRE, dívidas e impostos |
| `src/modules/projects/`, `products/` | Projetos e viabilidade; catálogo de produtos e serviços |
| `src/modules/ai-cfo/` | CFO virtual, contexto anonimizado, servidor MCP e chaves |
| `src/modules/integrations/` | Central de webhooks, conciliação (OFX/CSV/PDF), OCR de recibos, alertas, agenda e backup |
| `src/modules/settings/`, `vault/` | Empresas, contas e grupos; cofre de privacidade; segurança e SQL |
| `server.ts`, `server/` | Express: `/api/cfo/*`, `/api/mcp`, webhooks, automação; `authMiddleware` valida o JWT |
| `server/integrations/` | `webhookRoutes`, `webhooks/` (adaptadores Asaas, Mercado Pago, Stripe, JSON custom), `history/` + `historyRoutes` (importação de histórico por API), `mercadopago/` (extrato do Mercado Pago), `sicoob/` (extrato do Sicoob), `dbBackup/` (backup do banco e uso do plano), `authz.ts`, `alerts/`, `google/`, `backupService`, `dailyJobs` |
| `server/crypto/secretBox.ts` | AES-256-GCM para credenciais e backups |
| `supabase/migrations/` | `0001`…`0017`, aplicadas manualmente |
| `deploy/receive.sh`, `Dockerfile`, `.github/workflows/deploy.yml` | Pipeline de deploy |
| `scripts/` | Testes (`run-tests.ts`) e restauração de backup |

## Autenticação
Supabase Auth, e-mail + senha ou Google, seguidos de TOTP. O app só aceita sessão em **aal2**
(`bootstrapSession` em `App.tsx`). O servidor valida o JWT e usa o `tenant_id` dele; nunca confia no corpo.

## Dados
O navegador consulta tabelas e views do Supabase com RLS. O servidor usa a service role apenas para
integrações (webhooks, importações, alertas, backup). Saldo de conta = soma de lançamentos
(`v_account_balances`, migration 0002).

## Webhooks e eventos
`POST /api/webhooks/:provedor/:segredo` → adaptador normaliza (`NormalizedPaymentEvent`) →
`applyNormalizedEvent` cria ou liquida lançamentos de forma idempotente. A URL pública exibida usa `APP_URL`.
Credenciais por conexão ficam em `integration_connections.credentials_encrypted` (cifradas).
O segredo de assinatura (`signing_secret_encrypted`) pode ser trocado depois pela tela da conexão (`PATCH` com `signing_secret`, validado por `connectionSecrets.ts`); o valor antigo deixa de valer na hora, nada do segredo volta em resposta e a auditoria registra só o nome do campo.

**Idempotência por pagamento (spec 004).** O mesmo pagamento pode chegar por webhook ou por importação, em contas diferentes.
A chave de deduplicação fica em `transactions` (`external_source`, `external_ref`, `external_role` = income | fee | refund)
com índice único `(tenant_id, external_source, external_ref, external_role)`. Quem grava é `server/integrations/history/paymentUpsert.ts`
(`upsertPayment`, intenções `open | settled | void | refund`), usado por `applyNormalizedEvent` (webhook) e pelo executor da importação:
pendente → liquidado atualiza as mesmas linhas (nunca regride, nunca troca valor nem conta); cancelado/estornado importado vira receita
`canceled` (fora do saldo); violação da chave única vira "já existe". Linhas antigas, só com o marcador `webhook:{provedor}:{id}:{estado}` em `notes`,
são reconhecidas e adotam a chave.

## Botão "Testar" de uma conexão
`POST /api/integrations/connections/:id/test` monta um evento assinado e o confere (`checkConnectionWithEvent`): assinatura, leitura do evento e
empresa/conta de destino. **Não grava nada** (nem lançamento, nem `webhook_events`). Indisponível para o Mercado Pago, cuja assinatura não cobre o corpo.

## Importação de histórico por API (spec 004)
Asaas e Mercado Pago. A chave de API fica no mesmo campo cifrado da conexão (`credentials_encrypted`, `api_access_token`) e nunca volta ao navegador
(`api_key_configured` é só um booleano).
- **Rotas** (`historyRoutes.ts`, JWT aal2, tenant do JWT): `POST /api/integrations/connections/:id/history/start`, `POST /api/integrations/history/:runId/step`,
  `GET …/history/:runId`, `POST …/cancel`, `GET /api/integrations/connections/:id/history/latest`.
- **Execução em lotes** (`historyRunner.ts`): o navegador chama `step` repetidamente; cada passo processa uma página e grava cursor e contadores em `import_runs`
  (leitura pelo titular sem as colunas `cursor` e `customers`). Falha deixa a execução `failed` com o cursor; `step` retoma. Uma execução ativa por conexão.
  Período máximo de 12 meses em janelas mensais (`src/modules/integrations/historyPeriod.ts`); o Mercado Pago só alcança os últimos 12 meses a partir de hoje.
- **Clientes HTTP** (`providerClients.ts`): somente `GET`, espaçamento mínimo, espera no `429` (`RateLimit-Reset`), erro claro para chave recusada. O Asaas passa por uma
  fase de "clientes" (id → nome) porque a cobrança só traz o id.
- **Mapeamento** (`mappers.ts`): pago, em aberto (pendente, confirmado, vencido), cancelado, estornado; status desconhecido é ignorado com motivo.
- **Log**: um evento por pagamento em `webhook_events` com `source = 'api'` e payload reduzido (sem nome, e-mail, documento nem id do cliente).
- **Privacidade**: o nome do cliente é gravado só em `counterparty_name`, que o cofre de anonimização já trata como termo sensível.

## Extrato em duas camadas (spec 008)
Conciliação Bancária, toda no navegador com RLS (`src/modules/integrations/`).
- **Extrato:** cada linha do arquivo fica em `reconciliation_items` como veio, com `operation_type` (lista única em `operationTypes.ts`, igual ao CHECK da 0010) e `line_key` (anti-duplicidade, `statementLines.ts`); o saldo informado pelo OFX fica em `bank_statement_imports`.
- **Lançamentos:** `statement_line_links` liga cada linha a um ou mais lançamentos. A decisão vira ações em `reconciliationPlan.ts` e é gravada numa só transação pela função `resolve_statement_line` (migration 0010). Exceção: a parcela de empréstimo dá baixa antes (`payDebtInstallment`) e só então liga a linha.
- **Automação:** o casamento (`reconciliationEngine.ts`, um para um ou pela soma) é só sugestão. Sozinhas agem apenas as regras do titular (`statement_rules`, `statementRules.ts`), na importação e em linha sem sugestão.
- **DRE e saldo:** transferências e o grupo de movimentação financeira (7.x) ficam fora da DRE. Despesa de outra empresa = transferência + despesa na conta dela, marcadas na observação para não serem sugeridas no extrato dessa conta.
- **Privacidade:** descrições de extrato podem ter nomes; ficam no banco com RLS e entram só na lista de termos proibidos do contexto de IA (CA11).

## Extrato do Asaas por API (spec 009)
"Importar movimentações" na conexão Asaas. Reaproveita a execução em passos da spec 004 (`import_runs.kind = 'statement'`) e a camada de extrato da 008, no servidor (`server/integrations/history/`).
- **Executor** (`statementRunner.ts`): uma página de 25 linhas por passo, em janelas mensais; cada movimentação vira uma linha com `line_key = asaas:{id}`; linha de outra importação nunca é mexida. O saldo da última linha e o da véspera da data de início ficam na importação (`bank_statement_imports.file_format = 'api'`).
- **O que é certo** (`asaasStatementMapper.ts`, lista explícita): recebimento e taxa de cobrança (mesma chave de pagamento do webhook e do histórico, `paymentUpsert.ts`; a taxa vem do valor da linha), tarifas (2.2), antecipação (7.5, criada na primeira) e taxa de antecipação (8.2). Tudo gravado por `resolve_statement_line` (0012 aceita a chave externa). O resto fica na fila.
- **Regras do titular:** aplicadas no navegador quando a execução termina; o estorno de cobrança conhecida fica pronto para confirmar na Conciliação.
- **Antecipação na Visão Geral:** a 7.5 fica fora do Resultado e a quitação abate das Entradas (`anticipationCategoryIds`).
- **Privacidade:** o favorecido vem da descrição e fica em `counterparty_name`; CPF/CNPJ são mascarados na leitura; log e erros guardam só o id da movimentação.

## Extrato do Sicoob por API (spec 010)
Conexão `sicoob`, sem webhook, ligada a uma conta de uma empresa. `server/integrations/sicoob/`.
- **Acesso:** certificado A1 do titular (mTLS) e client id; só o escopo de consulta (`cco_consulta`), só `GET` de saldo e extrato, endereços fixos no código. O banco restringe o aplicativo por IP: o do servidor vai em `SERVER_PUBLIC_IP`, só para a tela informar.
- **Segredos:** `certificate.ts` abre o `.pfx` com o `openssl` (pela entrada padrão). Guarda-se o par PEM, client id e número da conta, cifrados em `credentials_encrypted`; o `.pfx` e a senha não são guardados. `config` tem só a validade do certificado e o final da conta.
- **Rotas** (`sicoobRoutes.ts`, JWT aal2): `POST /api/integrations/connections/sicoob`, `PUT …/:id/sicoob` (trocar certificado), `POST …/:id/sicoob/test` (consulta o saldo, não grava). A edição comum (`PATCH`) só muda nome e situação.
- **Importação** (`sicoobRunner.ts`, pelas rotas de histórico, `kind = 'statement'`): um mês por passo; `line_key = sicoob:{transactionId}` (estável entre consultas, conferido na conta real). Nada é lançado pelo servidor: tudo vai para a fila e as regras do titular rodam no navegador. O trecho do documento do favorecido é descartado (`maskDocuments.ts` cobre o resto). Mês sem extrato vira aviso; o saldo do banco é gravado quando o período chega a hoje.
- **Desfazer importação** (qualquer origem): a tela calcula o que sai e o que fica (`importUndo.ts`) e a função `undo_statement_import` (0015, `SECURITY INVOKER`) apaga numa transação. Lançamento que já existia nunca é apagado.
- **O que a importação criou** (spec 015): a ligação `origin = 'created'` e, para a venda gravada com a chave do pagamento (inclusive a receber do Asaas, sem linha), a lista `bank_statement_imports.created_transaction_ids` (0016), anotada pelos executores (`recordCreated`).

## Estorno de despesa (spec 014)
A devolução de um pagamento é uma **entrada** marcada com `is_reversal`, na categoria de despesa que anula e, se o titular apontar, ligada à despesa (`reversal_of_id`, migration `0017`).
- **Saldo, extrato e conciliação** a tratam como entrada comum. **Resultado** (DRE, rankings, cartões, projeto, base de imposto): todo cálculo passa por `resultEntry` (`core/reversal.ts`), que a lê como despesa negativa. Cálculo novo de receita ou despesa precisa usá-la.
- **Banco:** `validate_transaction_reversal` recusa categoria que não é de despesa, despesa de outro titular ou empresa e estornos que somem mais que ela. Excluir a despesa só desfaz o vínculo.
- Marca-se em "Editar lançamento" e ao criar pela Conciliação; não vira regra do extrato.

## Extrato do Mercado Pago (spec 011)
"Importar movimentações" na conexão Mercado Pago. `server/integrations/mercadopago/`, pelas rotas de histórico (`kind = 'statement'`). Só `GET`.
- **Fonte:** a consulta de pagamentos (`/v1/payments/search`, `range=date_last_updated`; os meses do período e, no último, até hoje). Traz o que a conta recebe e o que ela paga, em segundos, mas **não traz tudo**: visto um Pix pago por QR que só o relatório de liberações mostra. Também não informa o saldo. O relatório (completo, de minutos a mais de uma hora) foi descartado pelo usuário; o resultado do teste está no plano da spec 011.
- **Consulta instável:** a mesma busca pode devolver só parte dos pagamentos (visto: 5 ou 9 no mesmo mês). `searchUpdated` lê cada página 15 vezes (cerca de 0,3 s cada) e junta por id; se ainda faltar algo, reimportar completa sem duplicar. "Importar histórico" lê uma vez só.
- **Linhas** (`mapper.ts`): o pago com o saldo sai por `total_paid_amount` (com IOF) na data de criação; cartão, boleto e não aprovado ficam fora. Recebimento entra pelo líquido na data de liberação. Dinheiro transferido (`isMercadoPagoTransferIn`: `business_info.sub_unit = money_inflows`, pagador igual à conta, `money_transfer` ou `account_fund`) vai para a fila, nunca vira receita sozinho. Estorno é linha própria.
- **Sozinhas:** venda (receita cheia com a chave do webhook e do histórico, mais a taxa 2.2), e a ligação de receita ou estorno já lançados. O resto vai para a fila e as regras do titular rodam no navegador.
- **Chave:** `mercadopago:{id}` e `mercadopago:{id}:refund:{estorno}`. Documento, e-mail e id de pessoa não saem do mapeador.
- **Aviso automático e "Importar histórico":** pagamento sem `collector_id` desta conta é ignorado (compra não vira receita), e o dinheiro transferido também (spec 015, mesma função). Um cliente que paga por Pix por chave ou transferência só aparece por "Importar movimentações".

## Empresas e Pessoal (spec 012)
O titular tem um perfil **Pessoal** (linha de `companies` com `kind = 'personal'`, CPF no lugar do CNPJ, token `PES_01`, um por login). As duas visões nunca se somam.
- **Separação:** uma função só, `splitWorkspace` (`core/workspaceSpace.ts`), usada no navegador (telas, ponte MCP, análise diária) e no servidor (`loadTenantWorkspace`, de onde saem MCP, e-mail, WhatsApp e agenda). O cofre vai inteiro, porque é a lista de termos proibidos. O backup cifrado usa `selectTenantRows` e leva tudo, por ser cópia de segurança.
- **Defesas:** a ponte MCP recusa contexto do Pessoal, o alerta de análise crítica ignora `PES_01` e a leitura de recibo recusa o perfil.
- **CFO Virtual:** no Pessoal o contexto leva `profile: 'personal'`, o servidor acrescenta a instrução de pessoa física e a análise é gravada com `PES_01`. CPF e nomes são trocados por tokens.
- **Movimentos entre os lados:** declarados uma vez (`core/crossMovements.ts`), viram lançamentos com o mesmo `cross_movement_id`; o banco exclui e corrige em conjunto. `off_statement` marca as pontas do lado cujo banco não se moveu, que nunca são sugeridas no extrato.

## Plano de contas (spec 013)

- O plano nasce por gatilho no banco (`seed_default_categories_for_company`, hoje na `0013`; o do Pessoal
  na `0011`). O modo de demonstração repete as listas em `repository.ts`.
- Aba "Plano de contas" (empresas) e card "Categorias" (Pessoal) usam `settings/CategoryGroups.tsx`.
- `core/categoryRules.ts` diz o que pode mudar. Nas empresas: grupos 1.0–6.0; categoria padrão só muda de
  nome; 7.0 e 8.0 são lidos pelo código nas regras automáticas; não há exclusão nem troca de código ou tipo.
- O nome segue para a IA na leitura de comprovantes: CPF, CNPJ e nomes do Cofre são recusados.
- As proteções valem na aplicação, não no banco (quem grava direto é o próprio titular).

## Marca da instância (spec 005)
Um nome, um nome curto, um logo e um ícone de aba para a instância inteira, na tabela `app_branding` (uma linha, **sem `tenant_id`**: exceção à constituição nº 2, aprovada no plano) e no bucket privado `branding`. Só o servidor acessa (`server/brand/`); sem linha na tabela vale o padrão `Vértice`.
- `GET /api/brand` (e `/logo`, `/favicon`) é público, para a tela de login; alterar exige `owner`/`admin`. No navegador: `src/modules/core/brand.tsx` (`useBrand()`).
- `index.html` e `/manifest.webmanifest` saem do Express já com o nome; o manifesto fica fora do cache do service worker. O ícone do app já instalado não muda.
- Para IA externa (instruções do CFO e `privacyNotice` do MCP) o nome só vai quando não bate com nome de empresa nem termo do Cofre (`server/brand/aiSafeName.ts`).
- Nomes técnicos que **não** mudam: formato `vertice-backup`, `.vtxbak`, prefixo `vertice-backup-`, `vertice-privacy-mcp`, `vertice_product` (Stripe), chaves `vertice_*` do navegador, `vertice-credentials-v1`.

## Rotinas diárias
`server/integrations/dailyJobs.ts`, a partir das 7h (America/Sao_Paulo), só com `ENABLE_INTERNAL_SCHEDULER=true`
(produção): alertas por e-mail (Resend) e WhatsApp (Evolution API), sincronização de agenda e backup cifrado no Drive.

## Backup do banco e uso do plano (spec 006)
`server/integrations/dbBackup/`. Todo dia às 03:00 (America/Sao_Paulo, `DB_BACKUP_HOUR`), só na produção (`ENABLE_INTERNAL_SCHEDULER=true`) e com `SUPABASE_DB_URL` definida,
o agendador (`startDbBackupScheduler`) roda `pg_dump --format=custom` (schemas `public` e `auth`), cifra com a mesma `BACKUP_ENCRYPTION_KEY` do backup lógico (formato `.vtxbak`, extensão `.vtxdb`),
grava em `/backups` (no VPS, `/opt/financeiro-inteligente/backups`, montada só no `main`; 14 arquivos) e envia uma cópia ao Drive do titular `OWNER_TENANT_ID` (pasta própria, 14 arquivos). O resultado fica em `status.json`.
A senha do banco só existe em `PGPASSWORD` do processo filho (`pgConnection.ts`); erros passam por `redactConnectionError`. O mesmo job mede o uso (`pg_database_size` e soma de `storage.objects`)
e dispara alertas (`backup_failed`, `usage_high`) pelos canais de e-mail/WhatsApp. A tela é a aba "Banco e backups" em Segurança & SQL (`GET /api/ops/db-status`, `POST /api/ops/db-backup/run`, só `owner`/`admin`, checado em `authz.ts`).
Teste de restauração: `deploy/restore-test.sh` (decifra no contêiner, restaura num Postgres 17 descartável, compara contagens). A imagem instala o `postgresql-client-17` pelo repositório oficial do PostgreSQL
(o cliente 15 do Debian da imagem não copia um servidor 17). Caminho para um Supabase próprio: `docs/supabase-self-host.md`.

## Deploy
`push` em `dev`/`main` → GitHub Actions (tsc, testes, build) → tar por SSH ao usuário `deploy` do VPS →
`receive.sh` (build Docker, container em 127.0.0.1:3101 dev / 3102 main, healthcheck, rollback) →
nginx/CloudPanel com HTTPS. Variáveis em `/opt/financeiro-inteligente/env/*.env`.

## Dívidas conhecidas
- Navegação sem URL por tela (spec 002).
- Cores fixas em ~2.400 pontos, sem tokens de tema (fora do escopo da spec 005 desde 2026-11-27: temas foram retirados).
- Sem saldo inicial de conta (spec 003).
- Textos "Módulo N" na interface (spec 001).
- `npm start` aponta para `node server.ts`, que não funciona em produção.
- Bundle principal ~1,3 MB.
