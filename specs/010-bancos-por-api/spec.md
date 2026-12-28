# Spec 010 — Bancos por API: Sicoob e C6

- **Status:** rascunho
- **Criada em:** 2026-12-27 (como "bancos por arquivo"; reescrita no mesmo dia)
- **Aprovada em:** —
- **Responsável pela aprovação:** usuário

## Problema
O Sicoob e o C6 não exportam o extrato em OFX (informado pelo usuário em 2026-12-27). Hoje o extrato deles só entra por PDF, e com os dados reais isso deu errado:

- **PDF perde o detalhe:** as 20 linhas de uma importação e as 6 da outra ficaram, cada uma, com apenas **2 descrições diferentes** (o tipo da operação, como "Pix emitido").
  Sem saber para quem foi cada uma, não dá para classificar.
- **Arquivo na conta errada:** um extrato do Sicoob foi importado na conta do C6 sem nenhum aviso, e uma linha virou receita nela.
- **Não há como desfazer** uma importação pela tela.

Os dois bancos oferecem API de extrato para o próprio correntista. O usuário quer conectar essas APIs.

## Histórias de usuário
- Como titular, quero importar o extrato do Sicoob e do C6 de um período sem baixar arquivo.
- Como titular, quero ver em cada linha o que foi e para quem.
- Como titular, quero ter certeza de que o sistema só **lê** a minha conta, sem poder movimentar dinheiro.
- Como titular, quero que o saldo do sistema bata com o do banco.
- Como titular, quero desfazer uma importação errada.

## Comportamento esperado

### Conectar
1. Em **Integrações**, o titular cria uma conexão **Sicoob** ou **C6**, ligada a **uma conta** cadastrada de uma empresa, e informa os dados que o banco entrega
   (identificador da aplicação, segredo quando houver, e o certificado digital). Quem cola e envia esses dados é o titular.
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
- [ ] CA1: com as credenciais do titular, **Testar** responde sucesso em cada banco sem criar linha nem lançamento; credencial errada ou vencida mostra uma mensagem que diz o que corrigir.
- [ ] CA2: para um período encerrado, o número de linhas, a soma das entradas e a soma das saídas conferem com o extrato do aplicativo de cada banco.
- [ ] CA3: cada Pix, transferência e boleto mostra o favorecido ou pagador que o banco informa.
- [ ] CA4: reimportar o mesmo período, ou um sobreposto, resulta em 0 linhas e 0 lançamentos novos.
- [ ] CA5: com a fila vazia e o saldo inicial correto, a diferença entre o saldo do sistema e o do banco é R$ 0,00.
- [ ] CA6: certificado e segredos não aparecem em resposta, log nem tela; a permissão pedida ao banco é só de leitura.
- [ ] CA7: desfazer uma importação remove as linhas; o saldo volta ao de antes quando os lançamentos criados por ela são apagados; os que já existiam continuam.
- [ ] CA8: nenhuma linha guardada tem CPF ou CNPJ de terceiro por extenso; nada do extrato vai para IA externa.
- [ ] CA9: testes automáticos cobrem a leitura de cada banco com respostas **fictícias** que imitam as reais.

## Fora de escopo
- Pagar, transferir, enviar Pix ou emitir boleto.
- Contas **pessoais** nesta versão. O Sicoob aceita pessoa física com e-CPF A1; o C6 é só PJ. Pode entrar depois.
- Fatura de cartão de crédito.
- Agregador de Open Finance (serviço pago que passaria a ver os dados).
- Importação automática diária (pode vir depois que a manual estiver conferida).

## Pré-requisitos (ações do usuário)
Sicoob: conferido na documentação oficial do portal de desenvolvedores e no sandbox em 2026-12-27. C6: fontes **não oficiais** (o portal recusou a leitura automática); confirmar no banco.

| Banco | O que fazer | A confirmar |
|---|---|---|
| Sicoob | No [portal de desenvolvedores](https://developers.sicoob.com.br/), criar o aplicativo (Meus Aplicativos → Nova Aplicação) com a API Conta Corrente e enviar **só a parte pública** do certificado. Conta empresarial: autorizar depois em "Autorização para Uso de APIs" no Sicoobnet Empresarial. | Precisa de certificado **A1** ICP-Brasil (e-CNPJ da empresa; e-CPF se pessoa física) com "Autenticação de Cliente". |
| C6 | No Web Banking da conta PJ, com o usuário Master, em "Integrações via API": gerar a chave com permissão de **Extrato** e baixar o certificado (só dá para baixar na hora). | Se a tela deixa gerar a chave para um sistema próprio ou **só escolhendo um parceiro** da lista. Se for só parceiro, o C6 fica de fora. |

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade), nº 3 (segredos: inclui a chave privada do certificado), nº 4 (idempotência), nº 5 (dinheiro `NUMERIC`), nº 6 (testes), nº 8 (sem jargão), nº 10 (dados reais: apagar pede confirmação).
- Migration prevista só aditiva, aplicada **manualmente** no Supabase antes da publicação.
- Certificados, chaves e extratos reais **nunca** entram no repositório.

## O que a documentação oficial e o sandbox do Sicoob confirmaram (2026-12-27)
- Login: `client_credentials` com certificado nos dois lados (mTLS), em `https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token`, escopo **`cco_consulta`** (só consulta).
- Base: `https://api.sicoob.com.br/conta-corrente/v4`; sandbox em `https://sandbox.sicoob.com.br/sicoob/sandbox/conta-corrente/v4`. Limite de 2 consultas por segundo.
- `GET /saldo?numeroContaCorrente=N` devolve `saldo`, `saldoBloqueado`, `saldoLimite`.
- `GET /extrato/{mes}/{ano}?numeroContaCorrente=N` (opcionais `diaInicial`, `diaFinal`, `agruparCNAB`): uma consulta por mês. Devolve saldos e `transacoes` com `tipo`, `data`, `dataLote`, `valor`, `descricao`, `descInfComplementar`, `cpfCnpj`, `numeroDocumento`.
- **Não há identificador único por movimentação.** A anti-repetição precisa de chave montada com os campos, contando as repetições idênticas.
- O aplicativo pode ser restrito ao IP do servidor (recomendado).
- O sandbox devolve texto aleatório: formatos de data e valor, tipos existentes, onde vem o nome do favorecido (CA3) e **até quanto tempo atrás** dá para consultar só aparecem com a conta real.

## Pontos para o plan (não são perguntas ao usuário)
- Reaproveitar o caminho da 009 (importação em lotes, chave anti-repetição, fila) e o cofre de credenciais das conexões.
- As chamadas exigem TLS com certificado do cliente (mTLS) a partir do servidor.
- Conferir os mesmos pontos do C6 na documentação oficial (com o usuário logado no banco) e, no Sicoob, o limite de histórico.

## Perguntas abertas
1. Você tem um **certificado digital A1 (e-CNPJ)** da empresa, em arquivo (`.pfx`/`.p12`)? Se não tiver, há custo anual para comprar.
2. No Web Banking do C6, em "Integrações via API", aparece a opção de gerar chave para **sistema próprio**, ou só a lista de parceiros?
3. Começamos pelo **Sicoob** (recomendado, porque o C6 depende da pergunta 2)?

## Registro de verificação
(preenchido por `/sdd-verify`: critério, resultado, evidência, data)
