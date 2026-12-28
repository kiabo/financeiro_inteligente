# Plan 010 — Banco por API: Sicoob

- **Status:** em-andamento
- **Spec:** `specs/010-bancos-por-api/spec.md` (aprovado em 2026-12-27)
- **Criado em:** 2026-12-27
- **Aprovado em:** 2026-12-27 ("aprovo o plano", com o certificado no servidor e a exceção do CA7)

## Abordagem
A conexão Sicoob é mais um provedor em `integration_connections`, sem webhook. O certificado e o client id ficam cifrados no mesmo campo das chaves de API.
A importação reaproveita a execução em passos (`import_runs`, spec 004/009) e a camada de extrato (008): **um passo por mês**, gravando as linhas.
O servidor **não lança nada sozinho**: todas entram na fila; as regras do titular são aplicadas no navegador ao terminar, como no Asaas.

Descartados: abrir o `.pfx` com uma biblioteca JavaScript (não cobre bem os formatos; o `openssl` é o que o teste real usou);
guardar o `.pfx` e a senha (basta o par PEM cifrado); encaixar o Sicoob no executor do Asaas (a lógica de cobrança e taxa não se aplica).

## Arquivos afetados

### Servidor
- `server/integrations/sicoob/certificate.ts` (novo) — `.pfx` + senha → certificado e chave em PEM, via `openssl pkcs12` pela entrada padrão (sem arquivo temporário; tenta também `-legacy`);
  confere senha, par chave/certificado, validade e "Autenticação de Cliente". Nenhuma saída do `openssl` vai para mensagem ou log.
- `server/integrations/sicoob/sicoobClient.ts` (novo) — `https` com certificado do cliente. Só faz o `POST` do token e `GET` de saldo e extrato, em endereços fixos no código;
  espaço de 600 ms entre chamadas, espera no `429`, tempo limite. Transporte injetável para os testes.
- `server/integrations/sicoob/sicoobMapper.ts` (novo) — movimentação → linha: data, sinal (`DEBITO`/`CREDITO`), tipo de operação (`suggestOperationType` sobre `descricao`),
  descrição com o favorecido e a mensagem de `descInfComplementar` (separados por `|@`), `counterparty_name`. O trecho do documento é **descartado**. Lançamento com data futura fica de fora.
- `server/integrations/sicoob/sicoobRunner.ts` (novo) — início e passo da execução; `line_key = sicoob:{transactionId}`; respeita a data de início da conta;
  mês "Extrato não disponível" entra no resumo como aviso e a execução segue. Se o período chega até hoje, grava o saldo de `/saldo` na importação.
- `server/integrations/sicoob/sicoobRoutes.ts` (novo) — criar conexão, trocar certificado, testar.
- `server/integrations/history/maskDocuments.ts` (novo, sai de `providerClients.ts`) — passa a reconhecer também `99.999.999 9999-99` e raiz de CNPJ (`99.999.999`, comum em nome de MEI).
- `server/integrations/history/historyService.ts`, `historyStores.ts`, `historyRunner.ts` — desviar `kind = 'statement'` por provedor; ler a credencial do Sicoob.
- `server/integrations/webhookRoutes.ts` — `PATCH` não pode mexer na configuração do Sicoob; `presentConnection` já não devolve campos cifrados.
- `server.ts` — montar o roteador novo.
- `Dockerfile` — instalar `openssl` explicitamente.
- `.env.example` — `SERVER_PUBLIC_IP` (opcional; o endereço que o titular cadastra no banco).

### Navegador (`src/modules/integrations/`)
- `IntegrationsHubView.tsx` — provedor "Sicoob" no diálogo de nova conexão (client id, número da conta, arquivo do certificado, senha; IP do servidor a cadastrar);
  no cartão: validade do certificado (aviso a 30 dias), **Testar**, **Importar movimentações**, **Trocar certificado**; sem endereço de webhook.
- `components/HistoryImportModal.tsx`, `historyPeriod.ts`, `types.ts`, `integrationsApi.ts` — aceitar o provedor; avisar quando já há linhas de arquivo (PDF/OFX/CSV) na conta e no período.
- `importUndo.ts` (novo) — calcula o que o desfazer vai apagar e o que vai manter (função pura, testada).
- `ReconciliationView.tsx` — cartão **Importações** da conta, com **Desfazer** e a lista do que sai e do que fica.

Reaproveitar: `encryptSecret` (`server/crypto/secretBox.ts`), `SupabaseStatementStore.createImport/updateImport/insertLine/findLines`, `buildMonthlyWindows`,
`suggestOperationType`, `applyStatementRules`, `balanceDifference` (o saldo na tela já existe).

## Banco de dados
`supabase/migrations/0015_extrato_sicoob.sql`, aditiva e idempotente, **aplicada manualmente antes da publicação** (testada antes num Postgres descartável):
1. `integration_connections`: `sicoob` no CHECK de provedor; a regra que exige endereço de webhook passa a dispensá-lo para `sicoob` (empresa e conta continuam obrigatórias).
2. `import_runs`: `sicoob` no CHECK de provedor.
3. Função `undo_statement_import(p_import_id, p_delete_created)`, `SECURITY INVOKER` (vale a RLS do titular), `EXECUTE` só para `authenticated`. Numa única transação:
   recusa se há execução em andamento; se pedido, apaga os lançamentos **criados** por aquela importação, **menos** os ligados também a linha de outra importação
   (ou cujo par entre empresa e Pessoal esteja); apaga a importação (linhas e ligações saem em cascata).

Sem tabela nova e sem coluna nova.

## Contratos
- `POST /api/integrations/connections/sicoob` `{ label, company_id, account_id, client_id, account_number, certificate_base64, certificate_password }` → `201 { connection }`
- `PUT /api/integrations/connections/:id/sicoob` `{ client_id?, account_number?, certificate_base64?, certificate_password? }` → `{ connection }`
- `POST /api/integrations/connections/:id/sicoob/test` → `{ ok: true }` (consulta o saldo; não grava nada)
- Importação: as rotas atuais de histórico (`history/start` com `kind: 'statement'`, `step`, `cancel`, `latest`).

`credentials_encrypted`: `{ client_id, account_number, cert_pem, key_pem }`. A senha e o `.pfx` não são guardados.
`config` (visível ao navegador): `{ cert_valid_until, account_last4 }`.

## Exceção em relação à spec (precisa do seu ok)
**CA7:** o desfazer remove as linhas e, se você quiser, os lançamentos que a importação criou. Um lançamento **que já existia** e só foi marcado como pago por essa importação
**continua pago** (o sistema não guarda o estado anterior). A tela lista esses casos para você conferir.

## Riscos e mitigação
- **O certificado A1 é a identidade digital da empresa**, não só a chave do banco: serve para assinar documentos e acessar serviços do governo. Ele passa a ficar no servidor, cifrado.
  Quem tivesse o servidor e a chave de cifragem poderia usá-lo. Mitigação: cifrado em repouso, nunca devolvido nem registrado, senha não guardada. Opção mais segura: um segundo certificado só para isto, que pode ser revogado sem afetar o principal (tem custo).
- **`transactionId` pode mudar entre consultas** (não documentado). Primeira tarefa: consultar o mesmo mês duas vezes com a conta real e comparar. Se mudar, **paro** e reviso a anti-repetição.
- **O servidor pode não conseguir falar com o Sicoob** (IP não cadastrado ou proteção contra datacenter). Conferir do servidor, sem credencial, antes de construir a tela.
- **O IP do servidor mudar** faz a consulta voltar a dar "não autorizado": a mensagem diz o que conferir.
- **Linhas em dobro com o PDF já importado** (há 20 linhas pendentes de um PDF na conta Sicoob): aviso antes de importar e o desfazer.
- **Histórico:** o teste real só trouxe movimentações de novembro e dezembro. Além disso, a conta começa em 30/11: o que é anterior já está no saldo inicial e fica de fora.

## Rollback
Reverter o código (o anterior ignora conexões `sicoob`). A migration pode ficar. Para desfazê-la: apagar as conexões `sicoob` (pede confirmação), restaurar os dois CHECK e a regra do webhook e remover a função.

## Estratégia de teste
Automáticos (`npm test`), só com dados **fictícios** e certificados gerados na hora:
- certificado: formato novo e antigo, senha errada, chave que não combina, vencido (CA1, CA6);
- cliente: só `POST` do token e `GET`; erros `401`/`429`; nada de segredo em mensagem ou resposta (CA1, CA6);
- mapeamento: sinais, tipos, favorecido, documento nunca gravado, inclusive `99.999.999 9999-99` (CA3, CA8, CA9);
- execução: meses, retomada, reimportação sem repetir, período sobreposto, data de início, mês indisponível (CA4);
- desfazer: o que sai e o que fica; a função SQL num Postgres 17 descartável (CA7).

No **cfo**, com a sua conta: Testar (CA1); importar dezembro e comparar quantidade, entradas e saídas com o aplicativo do Sicoob (CA2); favorecidos na fila (CA3);
reimportar (CA4); com a fila vazia, diferença de saldo (CA5); certificado e client id ausentes das respostas e dos logs (CA6); desfazer e reimportar (CA7); busca por CPF/CNPJ nas linhas gravadas (CA8).
