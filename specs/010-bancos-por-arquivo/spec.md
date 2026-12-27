# Spec 010 — Bancos por arquivo: C6 e Sicoob

- **Status:** rascunho
- **Criada em:** 2026-12-27
- **Aprovada em:** —
- **Responsável pela aprovação:** usuário

## Problema
C6 e Sicoob não têm consulta por API neste sistema: o extrato entra por arquivo, na Conciliação Bancária (spec 008). A leitura atual é genérica e nunca foi
conferida com os arquivos desses dois bancos. O que já se viu com os dados reais:

- **PDF perde o detalhe:** nas duas importações por PDF, as 20 linhas de uma e as 6 da outra ficaram, cada uma, com apenas **2 descrições diferentes** (o tipo da operação,
  como "Pix emitido"). Sem saber para quem foi cada uma, não dá para classificar.
- **Arquivo na conta errada:** um extrato do Sicoob foi importado numa conta do C6 sem nenhum aviso, e uma linha virou receita nessa conta.
- **Não há como desfazer** uma importação pela tela.
- **Saldo:** a comparação com o banco só aparece quando o arquivo é OFX.
- **Risco de sumir linha no CSV:** duas linhas com o mesmo número de documento, data e valor são tratadas como uma só.

## Histórias de usuário
- Como titular, quero importar o extrato do C6 e do Sicoob e ver, em cada linha, o que foi e para quem.
- Como titular, quero ser avisado quando o arquivo não é da conta que escolhi.
- Como titular, quero desfazer uma importação errada.
- Como titular, quero conferir se o saldo do sistema bate com o do banco.

## Comportamento esperado

### Importar
1. A Conciliação Bancária lê os arquivos **OFX** e **CSV** exportados pelo C6 e pelo Sicoob (conta pessoal e de empresa). Cada movimentação do arquivo vira uma linha,
   com data, valor, sinal e a descrição completa, incluindo favorecido ou pagador quando o arquivo traz.
2. Linhas de saldo, totais, cabeçalhos e lançamentos futuros não viram movimentação.
3. Operações iguais no mesmo dia, que o banco lista separadas, entram separadas.
4. Reimportar o mesmo período, ou um sobreposto, não repete linha nem lançamento.
5. CPF, CNPJ e dados bancários de terceiros são mascarados antes de a linha ser guardada.
6. O arquivo é lido no navegador; nada dele vai para IA externa.

### Conta certa
7. Quando o arquivo identifica um banco ou uma conta diferente da conta escolhida, o sistema avisa **antes de gravar** e só continua com confirmação.

### Desfazer
8. Cada importação pode ser desfeita. As linhas sem lançamento saem; se alguma linha já virou ou foi ligada a um lançamento, a tela lista quais e o titular decide
   se o lançamento **criado** por ela também é apagado. Lançamento que já existia e só foi ligado nunca é apagado.

### Saldo
9. Quando o arquivo informa o saldo, a tela mostra o saldo do banco, o do sistema na mesma data e a diferença (como na 008).

## Critérios de aceite
- [ ] CA1: para um arquivo real de cada banco, o número de linhas, a soma das entradas e a soma das saídas conferem com o extrato do banco.
- [ ] CA2: cada linha de transferência, Pix e boleto mostra o favorecido ou pagador que o arquivo traz.
- [ ] CA3: reimportar o mesmo arquivo, ou um período sobreposto, resulta em 0 linhas e 0 lançamentos novos.
- [ ] CA4: duas operações iguais no mesmo dia no arquivo viram duas linhas.
- [ ] CA5: importar um arquivo do Sicoob numa conta do C6 (e o contrário) mostra o aviso antes de gravar.
- [ ] CA6: desfazer uma importação remove as linhas; o saldo volta ao de antes quando os lançamentos criados por ela são apagados; os lançamentos que já existiam continuam.
- [ ] CA7: com a fila vazia e o saldo inicial correto, a diferença entre o saldo do sistema e o do arquivo é R$ 0,00.
- [ ] CA8: nenhuma linha guardada tem CPF ou CNPJ de terceiro por extenso; nada do arquivo sai para IA externa.
- [ ] CA9: testes automáticos cobrem o formato de cada banco com arquivos **fictícios** que imitam os reais.

## Fora de escopo
- **PDF dos dois bancos**, se os dois exportarem OFX ou CSV (ver Perguntas abertas). O PDF continua disponível como hoje, com o aviso de conferir.
- Abrir a fatura do cartão compra a compra (decisão da 008).
- Conexão automática com o banco (API ou Open Finance).

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade), nº 4 (idempotência), nº 5 (dinheiro `NUMERIC`), nº 6 (testes), nº 10 (dados reais: apagar pede confirmação).
- Se precisar de migration, será só aditiva e aplicada **manualmente** no Supabase antes da publicação.
- Os extratos reais **nunca** entram no repositório.

## Pontos para o plan (não são perguntas ao usuário)
- Leitura atual: `src/modules/integrations/reconciliationEngine.ts` (`parseOFX`, `parseCSV`, `parsePdfStatementText`) e `statementLines.ts` (chave anti-repetição).
- A regra `csv:{documento}:{data}:{valor}` é a causa do risco do item 3.
- Para o aviso de conta errada: `BANKID`/`ACCTID` no OFX; a conta tem `institution_name` e `last_four`.
- A [página do C6](https://www.c6bank.com.br/blog/extrato-bancario) indica OFX, CSV e XLS pelo Web Banking. Para o Sicoob não achei fonte oficial.

## Perguntas abertas
1. O C6 e o Sicoob deixam você baixar o extrato em **OFX**? Se sim, o PDF fica fora.
2. Pode exportar um OFX e um CSV de cada banco (de preferência de um mês já encerrado) e me dizer a pasta? Posso também olhar os PDFs que já estão em `Downloads` e `Documentos`?
3. Quais contas você quer usar de fato: C6 e Sicoob, de empresa e Pessoal (as quatro cadastradas)?
4. Você usa **cartão de crédito** do C6 ou do Sicoob? (Hoje não há conta de cartão cadastrada.)

## Registro de verificação
(preenchido por `/sdd-verify`: critério, resultado, evidência, data)
