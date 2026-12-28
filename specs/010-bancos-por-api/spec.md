# Spec 010 — Bancos por API: Sicoob

- **Status:** concluído
- **Criada em:** 2026-12-27 (como "bancos por arquivo"; reescrita no mesmo dia)
- **Aprovada em:** 2026-12-27 ("aprovo a spec 010, só com o Sicoob")
- **Responsável pela aprovação:** usuário

## Problema
O Sicoob e o C6 não exportam o extrato em OFX (informado pelo usuário em 2026-12-27). Hoje o extrato deles só entra por PDF, e com os dados reais isso deu errado:

- **PDF perde o detalhe:** as 20 linhas de uma importação e as 6 da outra ficaram, cada uma, com apenas **2 descrições diferentes** (o tipo da operação, como "Pix emitido").
  Sem saber para quem foi cada uma, não dá para classificar.
- **Arquivo na conta errada:** um extrato do Sicoob foi importado na conta do C6 sem nenhum aviso, e uma linha virou receita nela.
- **Não há como desfazer** uma importação pela tela.

Os dois bancos oferecem API de extrato para o próprio correntista. O usuário quer conectar essas APIs, começando pelo **Sicoob** (o C6 vira uma spec própria depois).

## Histórias de usuário
- Como titular, quero importar o extrato do Sicoob de um período sem baixar arquivo.
- Como titular, quero ver em cada linha o que foi e para quem.
- Como titular, quero ter certeza de que o sistema só **lê** a minha conta, sem poder movimentar dinheiro.
- Como titular, quero que o saldo do sistema bata com o do banco.
- Como titular, quero desfazer uma importação errada.

## Comportamento esperado

### Conectar
1. Em **Integrações**, o titular cria uma conexão **Sicoob**, ligada a **uma conta** cadastrada de uma empresa, e informa o identificador do aplicativo (client id), o número
   da conta no banco e o certificado digital com a senha. Quem cola e envia esses dados é o titular.
2. O certificado, a chave e os segredos são guardados cifrados no servidor, nunca voltam para a tela e podem ser substituídos. A tela mostra a validade do certificado e avisa 30 dias antes de vencer.
3. **Testar** confere a conexão consultando o banco, sem criar linha nem lançamento.
4. O sistema pede ao banco **somente** permissão de extrato e saldo. Não há, em nenhuma tela ou rotina, envio de Pix, pagamento, transferência ou emissão.

### Importar
5. **"Importar movimentações"** (como no Asaas, spec 009): o titular escolhe o período; o sistema avisa até onde o banco permite voltar. Roda em partes, com progresso, e pode ser retomada.
6. Cada movimentação vira **uma linha** na Conciliação Bancária da conta da conexão, com data, valor, sinal, tipo de operação (lista única da 008) e a descrição completa,
   com favorecido ou pagador quando o banco informa. CPF, CNPJ e dados bancários de terceiros são mascarados antes de gravar.
7. Tipo desconhecido entra como "Outros" e vai para a fila: nenhuma linha é descartada. Lançamentos futuros e linhas de saldo não viram movimentação.
8. Reimportar o mesmo período, ou um sobreposto, não repete linha nem lançamento. Operações iguais que o banco lista separadas entram separadas.
9. As linhas seguem as regras, a fila de revisão e as transferências que já existem (008). Nada é lançado sozinho sem certeza.
10. Se o período já tiver linhas vindas de PDF na mesma conta, a tela avisa **antes de gravar** e oferece desfazer aquela importação.

### Saldo
11. A tela mostra o saldo informado pelo banco, o saldo do sistema na mesma data e a diferença.

### Desfazer
12. Cada importação (por API ou arquivo) pode ser desfeita. As linhas sem lançamento saem; se alguma já virou ou foi ligada a um lançamento, a tela lista quais e o titular decide
    se o lançamento **criado** por ela também é apagado. Lançamento que já existia e só foi ligado nunca é apagado.

## Critérios de aceite
- [x] CA1: com as credenciais do titular, **Testar** responde sucesso sem criar linha nem lançamento; credencial errada ou vencida mostra uma mensagem que diz o que corrigir.
- [x] CA2: para um período encerrado, o número de linhas, a soma das entradas e a soma das saídas conferem com o extrato do aplicativo do Sicoob.
- [x] CA3: cada Pix, transferência e boleto mostra o favorecido ou pagador que o banco informa.
- [x] CA4: reimportar o mesmo período, ou um sobreposto, resulta em 0 linhas e 0 lançamentos novos.
- [x] CA5: com a fila vazia e o saldo inicial correto, a diferença entre o saldo do sistema e o do banco é R$ 0,00.
- [x] CA6: certificado e segredos não aparecem em resposta, log nem tela; a permissão pedida ao banco é só de leitura.
- [x] CA7: desfazer uma importação remove as linhas; o saldo volta ao de antes quando os lançamentos criados por ela são apagados; os que já existiam continuam.
- [x] CA8: nenhuma linha guardada tem CPF ou CNPJ de terceiro por extenso; nada do extrato vai para IA externa.
- [x] CA9: testes automáticos cobrem a leitura do extrato com respostas **fictícias** que imitam as reais.

## Fora de escopo
- Pagar, transferir, enviar Pix ou emitir boleto.
- **C6**: fica para uma spec própria.
- Contas **pessoais** nesta versão (o Sicoob aceita pessoa física com e-CPF A1; pode entrar depois).
- Fatura de cartão de crédito.
- Agregador de Open Finance (serviço pago que passaria a ver os dados).
- Importação automática diária (pode vir depois que a manual estiver conferida).

## Pré-requisitos (ações do usuário)
Já feitos pelo usuário em 2026-12-27: aplicativo criado no portal de desenvolvedores do Sicoob, **ativo**, com a API Conta Corrente; certificado A1 da empresa em mãos (vale até 21/05/2027).

- O aplicativo está restrito por IP: o endereço público do servidor precisa estar cadastrado (a tela da conexão diz qual é). Sem isso o banco responde "não autorizado".

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade), nº 3 (segredos: inclui a chave privada do certificado), nº 4 (idempotência), nº 5 (dinheiro `NUMERIC`), nº 6 (testes), nº 8 (sem jargão), nº 10 (dados reais: apagar pede confirmação).
- Migration prevista só aditiva, aplicada **manualmente** no Supabase antes da publicação.
- Certificados, chaves e extratos reais **nunca** entram no repositório.

## O que foi confirmado (documentação oficial e teste com a conta real, 2026-12-27)
O teste foi rodado pelo usuário e mostrou só o formato das respostas, sem nomes, valores ou documentos.

- Login: `client_credentials` com certificado (mTLS) em `https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token`, escopo `cco_consulta openid` (só consulta).
- Base: `https://api.sicoob.com.br/conta-corrente/v4`, com o cabeçalho `client_id`. Limite de 2 consultas por segundo.
- `GET /saldo?numeroContaCorrente=N`: `saldo`, `saldoLimite`, `saldoBloqueado`.
- `GET /extrato/{mes}/{ano}?diaInicial&diaFinal&agruparCNAB=false&numeroContaCorrente=N`: uma consulta por mês, com saldos (`saldoAnterior`, `saldoAtual`, bloqueios e limite) e `transacoes`.
- Cada movimentação traz `transactionId`, `tipo` (`DEBITO` ou `CREDITO`), `valor`, `data`, `dataLote`, `descricao`, `numeroDocumento` e `descInfComplementar`.
  Nas 36 movimentações vistas, todos os `transactionId` eram diferentes. Não há campo de CPF ou CNPJ separado.
- O **nome de quem recebeu ou pagou o Pix vem** (em `descInfComplementar`), o que o PDF não dava.
- Histórico: dezembro (21) e novembro (15) com movimentações; outubro, setembro, agosto, junho e 12/2025 vieram vazios; 12/2024 responde "Extrato não disponível para o período".

## Pontos para o plan (não são perguntas ao usuário)
- Reaproveitar o caminho da 009 (importação em lotes, chave anti-repetição, fila) e o cofre de credenciais das conexões.
- Anti-repetição pelo `transactionId`. Antes de confiar, conferir que ele **não muda** entre duas consultas do mesmo mês.
- O favorecido e o documento vêm dentro de `descInfComplementar`, separados por `|@` (tipo de Pix, nome, documento, mensagem). O CNPJ vem como `99.999.999 9999-99` (com espaço): conferir que o mascaramento atual reconhece esse formato (CA8).
- As chamadas exigem certificado do cliente (mTLS) no login e na consulta. O certificado testado abre com o OpenSSL atual; prever também o formato antigo de arquivo `.pfx`.

## Perguntas abertas
1. A conta teve movimentações **antes de novembro de 2026**? O banco respondeu sem nenhuma em outubro e nos meses anteriores. Se havia, o histórico pela API é de cerca de 2 meses, e o que é mais antigo só entra por PDF.

## Registro de verificação
Verificado no cfo em 2026-12-28 com a conta real (sem valores aqui: extratos reais não entram no repositório). `tsc`, 411 testes e build verdes.

| CA | Resultado | Evidência |
|---|---|---|
| CA1 | ok | O usuário cadastrou a conexão e o **Testar** respondeu com sucesso, sem criar linha nem lançamento. Mensagem de credencial errada ou vencida só por teste automático. |
| CA2 | ok | O usuário comparou dezembro com o aplicativo do banco: quantidade de movimentações, total de entradas, total de saídas e saldo no fim de 30/11 bateram. |
| CA3 | ok | Todas as linhas importadas com favorecido ou pagador. |
| CA4 | ok | Segunda importação do mesmo período: 0 linhas novas, todas "já importadas", 0 lançamentos. Período sobreposto por teste automático. |
| CA5 | ok | O usuário classificou toda a fila; a tela mostra 0 a classificar, saldo do banco igual ao do sistema na mesma data e diferença R$ 0,00. |
| CA6 | ok | A resposta da lista de conexões traz só validade do certificado e final da conta; 0 ocorrências de certificado, chave, senha ou client id no registro do servidor. Escopo só de consulta (código e testes). |
| CA7 | ok | No cfo, desfazer removeu as linhas de um PDF e de uma importação do banco. Apagar lançamentos criados e preservar os existentes: testes automáticos e Postgres descartável (não havia lançamentos criados no cfo). |
| CA8 | ok | Nenhum CPF ou CNPJ no texto das linhas na tela; nada do extrato vai para IA externa. |
| CA9 | ok | Testes automáticos com respostas e certificados fictícios. |
