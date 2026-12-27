# Spec 011 — Mercado Pago: movimentações da conta

- **Status:** rascunho
- **Criada em:** 2026-12-27
- **Aprovada em:** —
- **Responsável pela aprovação:** usuário

## Problema
A importação do Mercado Pago (spec 004) traz só **recebimentos**. Os pagamentos feitos pela própria conta são ignorados de propósito (na verificação de 2026-11-27
a conta só tinha compras e assinaturas). Compras, Pix, transferências, saques, taxas e estornos não aparecem, então o saldo da conta no sistema não bate com o do
Mercado Pago e faltam despesas na DRE.

## Histórias de usuário
- Como titular, quero importar o extrato da conta Mercado Pago de um período sem baixar arquivo.
- Como titular, quero que recebimentos e taxas sejam resolvidos sozinhos e revisar só o resto.
- Como titular, quero que o saldo da conta no sistema bata com o do Mercado Pago.

## Comportamento esperado

### Importar
1. Numa conexão Mercado Pago com chave de API há a ação **"Importar movimentações"**: o titular escolhe o **período** (máx. 12 meses) e a **conta**.
2. O Mercado Pago gera o extrato como um relatório, que leva alguns minutos: a tela mostra "preparando", permite sair e retomar, e importa quando fica pronto.
3. Cada movimentação que altera o saldo vira **uma linha** na Conciliação Bancária daquela conta, com data, valor, descrição e tipo da lista única (spec 008).
   Tipo desconhecido entra como "Outros": **nenhuma linha é descartada**.
4. Linhas anteriores à data de início da conta são ignoradas. O resumo mostra: novas, já importadas, resolvidas sozinhas, a classificar e ignoradas.
5. Reimportar o mesmo período, ou um sobreposto, não repete linha nem lançamento.

### Resolvido sozinho (há certeza)
6. Recebimento já no sistema (webhook ou "Importar histórico"): a linha é ligada a ele, sem criar outro.
7. Recebimento que ainda não está no sistema: a receita é criada e ligada à linha.
8. Taxas cobradas pelo Mercado Pago: ligadas à taxa já lançada ou criadas como despesa de taxas de meios de pagamento.
9. As regras do titular (spec 008) valem nas linhas que sobram.

### Fica na fila de revisão
10. Compras, assinaturas, Pix enviado, transferências, saques, bloqueios, contestações e estornos sem cobrança conhecida, com o tipo sugerido.
    Onde o Mercado Pago informar para quem foi, a linha mostra o nome.

### Conferir o saldo
11. A tela da conta mostra o saldo do sistema na data da última linha e, quando o relatório informar o saldo, o do Mercado Pago e a diferença (como na 008).

## Critérios de aceite
- [ ] CA1: importar um período cria uma linha por movimentação; contagem, soma das entradas e soma das saídas conferem com o extrato mostrado no Mercado Pago, **incluindo** compras e Pix enviados.
- [ ] CA2: reimportar o mesmo período, ou um sobreposto, resulta em 0 linhas e 0 lançamentos novos.
- [ ] CA3: um recebimento já no sistema é ligado a ele; um webhook que chegue depois não duplica.
- [ ] CA4: cada taxa aparece uma única vez como despesa.
- [ ] CA5: compra, Pix enviado e transferência ficam na fila até o titular decidir (salvo regra dele).
- [ ] CA6: com a fila vazia e o saldo inicial correto, a diferença entre o saldo do sistema e o do Mercado Pago é R$ 0,00.
- [ ] CA7: linhas anteriores à data de início da conta não entram.
- [ ] CA8: nada é pago, transferido, estornado nem alterado em cobranças no Mercado Pago; chave inválida ou relatório que falha mostra mensagem clara e permite tentar de novo.
- [ ] CA9: nomes e textos das linhas não saem para IA externa; o log não os guarda; CPF, CNPJ e dados bancários de terceiros não são armazenados.
- [ ] CA10: testes automáticos cobrem tipos, ligação com recebimentos, taxas, repetição e relatório ainda em preparo, com respostas de exemplo.

## Fora de escopo
- Movimentar dinheiro, criar ou alterar cobranças e webhooks.
- Importação agendada ou automática.
- Abrir fatura de cartão de crédito compra a compra.
- Bancos por arquivo (spec 010).

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade), nº 3 (chave cifrada), nº 4 (idempotência), nº 5 (dinheiro `NUMERIC`), nº 6 (testes), nº 10 (conta real).
- **Exceção ao "só leitura":** pedir o relatório exige criar uma configuração de relatório e o próprio relatório na conta Mercado Pago. Não mexe em dinheiro,
  mas grava algo na conta (ver Perguntas abertas).
- Se precisar de migration, será só aditiva e aplicada **manualmente** no Supabase antes da publicação.

## Pontos para o plan (não são perguntas ao usuário)
- Fonte candidata: relatório de [dinheiro em conta](https://www.mercadopago.com.br/developers/en/docs/reports/account-money/introduction) (`/v1/account/settlement_report`), descrito como os movimentos que afetaram o saldo.
  O de [liberações](https://www.mercadopago.com.br/developers/en/docs/additional-content/reports/released-money/introduction) traz saldo por linha e pode servir para a conferência.
- A documentação **não afirma** que compras com saldo e Pix aparecem, nem informa período máximo, histórico disponível ou limite de consultas. Os relatórios não têm
  campo de nome do destinatário. **A primeira tarefa do plano é gerar um relatório real e conferir**; se não cobrir o CA1, parar e rever a spec.
- Reaproveitar a execução em passos e a camada de extrato da 009 (`statementRunner.ts`).

## Perguntas abertas
1. Posso criar a configuração de relatório e gerar relatórios na sua conta Mercado Pago? (Nenhuma operação com dinheiro; sem agendamento automático.)
2. Há conta Mercado Pago de empresa e Pessoal cadastradas. As duas entram? A Pessoal precisaria da própria chave de API.
3. Suas compras no Mercado Pago saem do **saldo** ou de um **cartão**? As pagas no cartão não mexem no saldo desta conta.
4. Você usa dinheiro reservado, cofrinho ou rendimento no Mercado Pago?

## Registro de verificação
(preenchido por `/sdd-verify`: critério, resultado, evidência, data)
