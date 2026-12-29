# Índice de specs

Fluxo e regras: `AGENTS.md` e `docs/sdd/README.md`.
Status: `rascunho` → `aprovado` → `em-andamento` → `concluído`.

| Nº | Spec | Spec | Plan | Tasks |
|---|---|---|---|---|
| 001 | [Remover referências a "Módulo N"](001-remover-referencias-modulos/spec.md) | concluído | concluído | concluído |
| 002 | [URL por tela](002-url-por-tela/spec.md) | concluído | concluído | concluído |
| 003 | [Saldo inicial e edição de conta](003-saldo-inicial-conta/spec.md) | concluído | concluído | concluído |
| 004 | [Importação de histórico por API](004-importacao-historico-api/spec.md) | concluído | concluído | concluído |
| 005 | [Nome e marca do sistema](005-marca-e-temas/spec.md) | concluído | concluído | concluído |
| 006 | [Supabase Free: backup e monitor](006-supabase-backup-monitor/spec.md) | concluído | concluído | concluído |
| 007 | [Trocar o segredo do webhook](007-trocar-segredo-webhook/spec.md) | concluído | concluído | concluído |
| 008 | [Importação completa das operações financeiras](008-importacao-completa-operacoes/spec.md) | concluído | concluído | concluído |
| 009 | [Asaas: movimentações da conta](009-asaas-movimentacoes/spec.md) | concluído | concluído | concluído |
| 010 | [Banco por API: Sicoob](010-bancos-por-api/spec.md) | concluído | concluído | concluído |
| 011 | [Mercado Pago: movimentações da conta](011-mercado-pago-movimentacoes/spec.md) | concluído | concluído | concluído |
| 012 | [Contas pessoais separadas das empresas](012-contas-pessoais/spec.md) | concluído | concluído | concluído |
| 013 | [Categoria de refeições e tela de categorias das empresas](013-categorias-empresas/spec.md) | concluído | concluído | concluído |
| 014 | [Estorno na categoria da despesa original](014-estorno-categoria-despesa/spec.md) | concluído | concluído | concluído |
| 015 | [Dinheiro transferido não vira receita; desfazer reconhece o que a importação criou](015-transferencia-e-desfazer/spec.md) | concluído | concluído | concluído |

Ordem sugerida: 001 → 004 concluídas; depois 007 (pequena), 006, 005 e 008 (grande; vira várias specs: 009 Asaas, 010 banco por API (Sicoob; o C6 depois), 011 Mercado Pago).

## Estado atual (2026-11-27) e próximos passos
- **2026-12-29 (014, noite):** concluída, em produção e verificada no cfo (CA1–CA11; o CA4 com ressalva registrada na spec). Não verificados no cfo: excluir a despesa original, Pessoal e restauração de backup.
- **2026-12-29 (014):** plano aprovado (migration `0017`); tarefas aprovadas (10), em implementação.
- **2026-12-29 (015):** concluída e verificada no cfo (migration `0016` aplicada). Dinheiro transferido no Mercado Pago não vira receita no aviso nem no histórico; desfazer apaga o que a importação criou.
- **2026-12-29 (011):** concluída e verificada no cfo. A fonte é a consulta direta de pagamentos (o relatório é completo, mas demora); ela é instável e é lida várias vezes.
- **2026-12-28 (011):** spec aprovada, só com a conta Mercado Pago da empresa. Plano aprovado; tarefas aprovadas em 2026-12-28.
- **2026-12-27 (010):** spec, plano e tarefas aprovados (só Sicoob). Construída na branch `feat/010-extrato-sicoob` (T01–T13); `0015` aplicada e publicada em `dev` e `main` (PRs #39 e #40); concluída em 2026-12-28, com CA1–CA9 verificados no cfo com a conta real. O C6 fica para depois.
- **2026-12-27 (tarde):** correção fora de spec do botão "Testar" (não grava mais lançamento) em produção e conferida no cfo. 006 verificada: CA2, CA3, CA6 e CA7 ok; CA4 falhou e foi corrigido (T16, T17, aprovadas); faltam CA1, CA5 e CA8 (encerrada no mesmo dia: o usuário dispensou o teste do alerta, e o que faltava ficou aceito por teste automático). 005: concluída, em produção e verificada no cfo (migration `0014`). 010 (reescrita para API do Sicoob e do C6, porque não exportam OFX) e 011: specs em rascunho.
- **2026-12-27:** 009 (extrato do Asaas) e 013 (categorias das empresas) concluídas e em produção (migrations `0012` e `0013`); a migration da 005 passa a `0014`.
- **001, 002 e 003: concluídas e em produção** (`dev` e `main` iguais; migration `0007` já aplicada no Supabase).
- **004: concluída e em produção** (`dev` e `main`; PRs #4–#7). Verificação no cfo: CA1, CA3, CA8, CA10 e CA2 (conferido pelo usuário) ok; CA4, CA5, CA7, CA12 e CA13 só por testes automáticos; CA6 parcial (sem recebimento real no Mercado Pago). Defeito do Mercado Pago (compras da própria conta virando receita) encontrado e corrigido. O usuário vai apagar os dados de teste e recomeçar limpo.
- **005 (nome e marca):** spec aprovada; marca única da instância, só administradores alteram, vale também em e-mails e WhatsApp. Plano aprovado (inclui a exceção à constituição nº 2: tabela sem `tenant_id`; migration `0010`). Tasks em rascunho (13).
- **006 (backup e monitor):** spec aprovada (03:00; `pg_dump` também no Drive). Plano aprovado (migration `0009`; variáveis `SUPABASE_DB_URL` e `OWNER_TENANT_ID` no env do `main`). Tasks em rascunho (15).
- **007 (trocar segredo do webhook):** concluída e em produção (PRs #10 e #11); verificada no cfo em 2026-11-27.
- **008 (importação completa de operações):** spec aprovada em 2026-12-24; plano e tarefas aprovados; T01–T18 em produção desde 2026-12-24 (migration `0010`; a da 005 passou a `0011` e, com a 012, passa a `0012`); concluída em 2026-12-24, com o CA10 aceito por teste automático. Ordem: 008 → 012 (contas pessoais) → 009 (Asaas), 010 (bancos por arquivo: C6 e Sicoob) e 011 (Mercado Pago).
- **012 (contas pessoais):** spec aprovada em 2026-12-24; plano aprovado em 2026-12-24 (migration `0011`); tarefas aprovadas em 2026-12-24 (17); T01–T18 concluídas; concluída em 2026-12-25, com CA1–CA6 verificados no cfo. 
- **Correção fora de spec:** PR #8 (mensagem clara ao excluir conta com lançamentos) mergeado e promovido para a `main` (PR #9) em 2026-11-27.
- Pendências fora das specs: Google já conectado no cfo (backup no Drive funcionando em 2026-11-27); webhooks do Asaas e do Mercado Pago do cfo já cadastrados pelo usuário
  (sem mexer no webhook "Gestão Comoequetalá").
  (Resolvido em 2026-11-27: o `.env` local passou a `ENABLE_INTERNAL_SCHEDULER=false` e o servidor local foi reiniciado; só o cfo roda as rotinas diárias.)
- Fluxo de cada spec: `/sdd-plan`, `/sdd-tasks`, `/sdd-implement`, `/sdd-verify` (Claude) ou `/sdd:plan` etc. (Gemini); promoção `dev` → `main` feita pelo agente (autorizada em 2026-11-27) quando tsc, testes e build passam e não há migration pendente; verificação no cfo.
