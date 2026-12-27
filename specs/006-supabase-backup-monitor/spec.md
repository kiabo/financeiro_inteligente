# Spec 006 — Supabase Free com backup e monitor de uso

- **Status:** concluído
- **Criada em:** 2026-11-26
- **Aprovada em:** 2026-11-27
- **Responsável pela aprovação:** usuário

## Problema
O sistema depende do Supabase (plano Free). O usuário teme custo e risco. Decisão tomada: **ficar no Free agora**,
sem self-hosting. O plano Free não tem backup diário gerenciado, limita o banco a 500 MB e o Storage a 1 GB,
e pausa projetos inativos por 7 dias.

## Histórias de usuário
- Como titular, quero uma cópia diária do banco guardada no meu VPS, para me recuperar de qualquer problema.
- Como titular, quero ver o quanto do limite Free estou usando e ser avisado antes de estourar.
- Como titular, quero saber o caminho para migrar para o Supabase self-hosted no futuro.

## Comportamento esperado
- Todo dia às **03:00** (America/Sao_Paulo), um job no VPS faz `pg_dump` do banco do Supabase, cifra com a chave de backup e guarda em
  `/opt/financeiro-inteligente/backups`, mantendo os últimos 14 dias.
- A mesma cópia cifrada também é enviada ao **Google Drive** do titular (pasta própria, retenção própria de 14 arquivos), em paralelo ao backup lógico do app.
- Há um comando/rotina de **teste de restauração** num Postgres temporário, comparando contagens das tabelas principais.
- Em Segurança & SQL, painel "Uso do plano": tamanho do banco (de 500 MB) e do Storage (de 1 GB), com aviso a partir de 70%.
- Alerta (e-mail/WhatsApp, já existentes) quando o backup diário falhar ou o uso passar de 70%.
- Documento `docs/supabase-self-host.md` descrevendo o caminho de migração (recursos, passos, riscos), sem executá-lo.
- O backup criptografado atual no Google Drive (o lógico do app) continua existindo, com o seu horário e retenção atuais.

## Critérios de aceite
- [x] CA1: após 24 h existe um arquivo cifrado novo por dia, e arquivos com mais de 14 dias são removidos.
- [x] CA2: o teste de restauração reproduz o banco num Postgres temporário e as contagens das tabelas principais batem.
- [x] CA3: o arquivo de backup não é legível sem a chave (conteúdo cifrado).
- [x] CA4: o painel mostra tamanho do banco e do Storage corretos (conferir com o painel do Supabase).
- [x] CA5: com uso simulado acima de 70%, o aviso aparece na tela e o alerta é enviado.
- [x] CA6: falha forçada do backup gera alerta.
- [x] CA8: depois do backup diário, o arquivo cifrado do `pg_dump` aparece no Drive, na pasta própria, e arquivos além dos 14 mais recentes são removidos de lá.
- [x] CA7: a senha do banco (connection string) não aparece em logs, repositório nem imagem Docker; fica só no env do VPS.

## Fora de escopo
- Instalar ou migrar para Supabase self-hosted (apenas documentar).
- Trocar o banco por PostgreSQL/MySQL puro.
- Replicação ou alta disponibilidade.

## Restrições e princípios aplicáveis
- Constituição nº 3 (segredos), nº 9 (reversível). O usuário fornece a connection string do banco no env do VPS.

## Perguntas abertas
- Nenhuma. (Resolvida: o `pg_dump` cifrado também vai ao Drive, mantendo os dois backups, cada um com a sua retenção.)

## Respostas do usuário
- **Horário do backup diário:** 03:00 (America/Sao_Paulo), conforme a proposta (2026-11-27: "às 3 serve sim").
- **Backup do VPS também no Drive:** sim, mantendo o backup lógico do app e o `pg_dump`, cada um com a sua retenção (2026-11-27: "sim, confirmo").

## Registro de verificação
Verificação de 2026-12-27 no cfo (código de `main` em `6f6cc10`; `tsc`, 345 testes e build verdes). Spec concluída em 2026-12-27: o usuário dispensou o teste do alerta de uso no cfo, e o CA5 e a remoção além de 14 arquivos (CA1, CA8) ficam aceitos por teste automático.

| CA | Resultado | Evidência |
|---|---|---|
| CA1 | ok (retenção por teste) | Um arquivo por dia no VPS: 24/12 (manual), 25, 26 e 27/12 às 03:0x, mais um manual em 27/12 13:42. A retenção de 14 ainda não pode ser vista em produção (5 arquivos; o 15º sai por volta de 06/01); está coberta por teste automático. |
| CA2 | ok | `deploy/restore-test.sh` com o backup de 27/12 13:42: 11 tabelas com contagens iguais (132 lançamentos, 318 eventos). |
| CA3 | ok | Cabeçalho `VTXBAK01`; nenhuma ocorrência de texto claro no arquivo; só abre com a chave (restauração do CA2). |
| CA4 | ok (após T16) | Primeira leitura reprovada: 16,1 MB na aba contra 0,032 GB no Supabase, porque a aba media só o banco `postgres`. Corrigido (T16, `63d9349`): a aba mostra 30,8 MB (6,2%), igual à consulta no Supabase (32.305.013 bytes). Storage confere (0). T17 (aviso de envio ao Drive) só por teste automático: o Drive está funcionando. |
| CA5 | aceito por teste automático | Não testado no cfo, por decisão do usuário em 2026-12-27 ("não precisa"). |
| CA6 | ok | Falha real do envio ao Drive em 24/12 gerou alerta por e-mail (`notification_logs`: `backup_failed`, `sent`); o WhatsApp falhou naquele dia e foi reconectado em 25/12. Falha do `pg_dump` coberta por teste automático. |
| CA7 | ok | Nenhuma URL com senha nos logs do contêiner; imagem sem as variáveis do banco e da chave; no repositório só há valores fictícios e marcadores. |
| CA8 | ok (retenção por teste) | Os arquivos de 25, 26 e 27/12 (inclusive o manual) aparecem na pasta do Drive. A remoção além de 14 ainda não pode ser vista; está coberta por teste automático. |
