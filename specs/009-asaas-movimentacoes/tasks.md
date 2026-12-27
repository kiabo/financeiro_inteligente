# Tasks 009 — Asaas: movimentações da conta

- **Status:** em-andamento
- **Plan:** `specs/009-asaas-movimentacoes/plan.md` (aprovado em 2026-12-25)
- **Branch:** `feat/009-asaas-movimentacoes` (sai da `dev` atualizada)
- **Aprovado em:** 2026-12-25

Uma tarefa por vez, em ordem. Marque `[x]` ao concluir. Commit: `feat(009): descrição (T01)`.
Antes de cada commit: `npx tsc --noEmit && npm test && npm run build`.
Tarefas marcadas **(usuário)** dependem de uma ação sua. A conta Asaas é real: **só consultas** (`GET`).

## Parte 1 — Conferir o Asaas e preparar o banco
- [x] T01 — **(usuário: autorizar)** Consulta de leitura ao extrato da conta real (e a um boleto, uma transferência e uma cobrança) para confirmar ordem das linhas, datas inclusivas, sinal de `value` por tipo, `balance` e alcance no passado. **Pronto quando:** as respostas estão nas notas abaixo, só com tipos, sinais e datas (sem nomes, valores ou documentos); diferença em relação ao plano → parar e atualizar o plano. (CA1, CA11)
- [x] T02 — `supabase/migrations/0012_extrato_asaas.sql` (colunas em `import_runs`, `bank_statement_imports` e `reconciliation_items`; formato `api`; `resolve_statement_line` com chave externa e `GRANT` a `service_role`; rollback comentado) e `supabase/tests/0012_test.sql`. **Pronto quando:** roda duas vezes num Postgres descartável; os testes passam, incluindo decisão sem os campos novos, chave externa repetida recusada e isolamento entre dois logins. (CA2, CA3)
- [x] T03 — **(usuário: autorizar)** Aplicar a `0012` no Supabase. **Pronto quando:** colunas e função conferidas por consulta de leitura, e a conciliação do cfo atual segue funcionando.

## Parte 2 — Importação no servidor (testes antes, com respostas fictícias)
- [x] T04 — `asaasStatementMapper.ts`: tipo do Asaas → tipo da 008 e ação, por lista explícita. **Pronto quando:** cada linha da tabela do plano tem teste; tipo desconhecido e sinal inesperado vão para a fila como o plano diz. (CA6, CA7, CA8)
- [x] T05 — `AsaasClient`: extrato, cobrança e cliente, só `GET`, descartando documentos e dados pessoais além do nome. **Pronto quando:** testes de paginação, chave recusada e permissão negada passam. (CA1, CA11, CA12)
- [x] T06 — `statementRunner.ts` e `statementStore.ts`, parte 1: gravar as linhas (janelas, data de início, `line_key`, favorecido tirado da descrição, saldo e saldo na véspera) e retomar. **Pronto quando:** contagem e somas batem com o exemplo; reimportar e período sobreposto dão 0 linhas; falha no meio retoma; log e erros sem nomes nem textos. (CA1, CA2, CA10, CA11, CA12)
- [x] T07 — Parte 2: cobranças e taxas, com a taxa no valor da linha do extrato (`upsertPayment` + ligação), lançamento manual parecido, cobrança em outra conta, cancelada ou com valor diferente. **Pronto quando:** webhook e histórico antes ou depois não duplicam e cada taxa aparece uma vez. (CA3, CA4, CA5)
- [x] T08 — Parte 3: tarifas, antecipações (categoria 7.5 criada quando faltar, taxa em 8.2) e referência de cobrança nos estornos. **Pronto quando:** no exemplo completo, com a fila resolvida, o saldo fecha e a DRE tem a receita uma vez, as taxas e a taxa de antecipação. (CA5, CA6, CA9)
- [x] T09 — Rotas e serviço: `kind` em `history/start`, `step` escolhe o executor, `PublicRun` com `kind` e `import_id`; conferir o backup. **Pronto quando:** `statement` fora do Asaas é recusado, há uma execução ativa por conexão e a importação de cobranças segue igual. (CA11)

## Parte 3 — Telas
- [x] T10 — Ação "Importar movimentações" na conexão Asaas, com progresso, cancelar, retomar e resumo (novas, já importadas, resolvidas, a classificar, ignoradas). **Pronto quando:** funciona no ambiente local com o executor de exemplo ou em teste, e a importação de cobranças não muda. (CA1, CA11)
- [x] T11 — Regras do titular aplicadas ao terminar (extrair de `importStatement`). Teste antes. **Pronto quando:** uma transferência com regra salva é resolvida sozinha e a importação por arquivo segue igual. (CA7)
- [x] T12 — Conciliação: favorecido na linha e no lançamento criado, estorno pré-preenchido, saldo do Asaas na véspera. Teste antes para as ações. **Pronto quando:** confirmar um estorno grava a chave da cobrança e um webhook depois não duplica. (CA7, CA9)
- [x] T13 — Categoria 7.5 nas empresas: fora do Resultado, com a baixa abatendo das Entradas; teste de privacidade (contexto de IA sem favorecido nem textos das linhas); `docs/architecture.md`. **Pronto quando:** testes verdes; uma venda antecipada aparece uma vez em Entradas e não altera o Resultado. (CA6, CA12)

## Parte 4 — Publicar e verificar
- [x] T14 — Publicar (`dev` → `main`). **Pronto quando:** deploy com sucesso e a tela de Integrações e a Conciliação abrem no cfo.
- [x] T15 — **(usuário)** Conferir se há OFX/CSV já importado na conta Asaas, o saldo inicial e a data de início; importar **um mês** e comparar contagem e somas com o painel do Asaas. **Pronto quando:** os números conferem. (CA1, CA9, CA10)
- [ ] T16 — Verificação final no cfo contra todos os critérios (`/sdd-verify 009`). **Pronto quando:** CA1–CA13 têm resultado, evidência e data na spec. (CA1–CA13)

## Notas de execução
(decisões e descobertas durante a implementação; mudança de escopo → parar e atualizar a spec)

### T01 — conferência só de leitura na conta real (2026-12-25)
Só `GET`; nada gravado; o script temporário foi apagado.

- **Ordem:** `order=asc` devolve do mais antigo ao mais novo; sem `order` vem do mais novo (e `order=desc` é igual). `balance` = anterior + `value` em todas as linhas de 12 meses.
- **Datas:** `startDate` e `finishDate` são inclusivas. O extrato alcança 2022-06-15.
- **Saldo:** o `balance` da última linha é o saldo atual de `/finance/balance`.
- **Entradas (+):** `PAYMENT_RECEIVED`, `RECEIVABLE_ANTICIPATION_GROSS_CREDIT`, `PAYMENT_FEE_REVERSAL`, `ASAAS_CARD_TRANSACTION_REFUND`, `PIX_TRANSACTION_DEBIT_REFUND`.
- **Saídas (−):** `PAYMENT_FEE`, `PAYMENT_MESSAGING_NOTIFICATION_FEE`, `INSTANT_TEXT_MESSAGE_FEE`, `INVOICE_FEE`, `PAYMENT_REVERSAL`, `RECEIVABLE_ANTICIPATION_DEBIT`, `RECEIVABLE_ANTICIPATION_FEE`, `TRANSFER`, `BILL_PAYMENT`, `ASAAS_CARD_TRANSACTION`.
- **Ids:** cobrança nas linhas de cobrança e notificação; só `anticipationId` nas de antecipação; `transferId` e `pixTransactionId` nas transferências; cartão sem id.
- **Permissões:** transferências, boletos e transações Pix respondem `403`; cobranças, extrato, saldo e antecipações funcionam.
- **Descrições:** as de transferência trazem o favorecido depois de "para".
- **Taxa:** em cobrança antecipada `netValue` = `value`, apesar da `PAYMENT_FEE` no extrato (plano ajustado).
- **Antecipação:** presente em quase toda cobrança; a baixa costuma cair no dia do recebimento (139 de 141 dias).

### T02 — migration 0012 (2026-12-25)
- Testada em Postgres 17 descartável, aplicada duas vezes. Com ela aplicada: 20 verificações da 0010, 28 da 0011 e 23 da 0012.
- O código 7.4 já é "Aporte e Empréstimo do Titular" (0011): a antecipação usa **7.5**.
- `resolve_statement_line` parte da versão da 0011, não da 0010.
- Excluir empresa ou conta com execução de extrato funciona (coberto no teste).

### T03 — 0012 aplicada no Supabase (2026-12-25)
SQL Editor, com autorização do usuário; hash do editor igual ao do arquivo. Colunas, CHECK, função e permissões conferidos por consulta de leitura; a Conciliação do cfo abre e lista as linhas.
A conta ligada à conexão Asaas (CTA_03) tem data de início 2026-11-27, 40 lançamentos com chave `asaas` e um CSV de janeiro todo ignorado (sem sobreposição com a API a partir da data de início).

### T06–T09 — importação no servidor (2026-12-25)
- Uma página de 25 linhas por passo; retomada pelo cursor; linha de outra importação (ou reaberta pelo titular) não é resolvida de novo.
- O teste achou um caso de duplicidade: a linha da taxa criava a receita mesmo havendo um lançamento manual igual. A proteção passou para `ensureCharge` e vale pelos dois caminhos.
- `statementStore.ts` não é coberto por teste automatizado (os testes usam o armazenamento em memória); a função do banco é coberta por `0012_test.sql`.
- Backup: exporta as tabelas com `select *`, então as colunas novas entram sem mudança.

### T10–T11 — tela e regras (2026-12-25)
- "Última execução" passou a ser pedida por tipo (`?kind=`), para uma janela não mostrar a importação da outra.
- As regras rodam no navegador quando a execução termina; linha com cobrança conhecida (`payment_ref`) não recebe regra.
- A tela nova foi conferida por tipos, testes e build; o teste visual fica para o cfo (login com TOTP é do usuário).

### T12–T13 — Conciliação, Visão Geral e privacidade (2026-12-25)
- O estorno sugerido aparece só quando há receita da cobrança, não há estorno lançado e nenhum outro lançamento casa; a despesa nasce sem categoria, como no webhook.
- CPF e CNPJ na descrição do extrato são mascarados na leitura (CA12).
- A 7.5 é reconhecida pelo código e pelo grupo de movimentação financeira.

### Ensaio com a conta real antes de publicar (2026-12-25)
Só `GET` no Asaas e `SELECT` no Supabase, com gravação em memória; saída só com contagens. Período 2026-11-01 a 2026-12-25.
- 103 linhas novas, 76 resolvidas sozinhas, 27 do cartão de débito a classificar, 112 anteriores à data de início, 0 erros.
- As 14 linhas de recebimento ligaram-se a receitas que já existiam (nenhuma receita nova); as taxas de cobrança, idem.
- O saldo do Asaas na véspera é igual ao saldo inicial da conta; véspera + linhas = último saldo.
- A única diferença de saldo: 2 lançamentos (receita e taxa, 2026-12-04) criados pelo botão "Testar" da conexão (`pay_test_…`, inexistente no Asaas). Apagar depende de confirmação do usuário.
- As leituras de `SupabaseStatementStore` funcionam no banco real. A categoria 7.5 ainda não existe na empresa (será criada na primeira importação).

### T14 — publicação (2026-12-25)
`dev` e `main` em `301ee70`, os dois deploys com sucesso. No cfo: Integrações mostra "Importar movimentações" só no Asaas e a janela abre; Conciliação e Fluxo & Lançamentos carregam, sem erro no console. Nenhuma importação foi iniciada.

### Lançamentos de teste excluídos (2026-12-25)
Com confirmação do usuário: a receita e a taxa do botão "Testar" (pagas em 2026-12-04, conta Asaas). Não havia outros lançamentos de teste. O evento continua no log de eventos.

### T15–T16 — importação real e verificação (2026-12-25)
- Importação de 27/11 a 25/12 feita pela tela, com o ok do usuário (não há OFX do Asaas): 103 linhas, 76 resolvidas, 27 a classificar, 0 erros; reimportação sobreposta sem nada novo.
- T15: o usuário conferiu com o painel do Asaas em 2026-12-27 e os números estão ok. T16 fica aberta até fechar os critérios pendentes (tabela na spec).
- Para desfazer a importação: ver "Rollback" no plano. Além dos 50 lançamentos criados, 12 taxas passaram de pendente a paga.
