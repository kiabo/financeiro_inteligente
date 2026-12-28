# Spec 011 — Mercado Pago: movimentações da conta

- **Status:** aprovado
- **Criada em:** 2026-12-27
- **Atualizada em:** 2026-12-28
- **Aprovada em:** 2026-12-28 ("aprovo a spec 011, só a conta da empresa por enquanto")
- **Responsável pela aprovação:** usuário

## Problema
O sistema não vê a maior parte do que acontece na conta Mercado Pago:

- **"Importar histórico" (spec 004) traz só recebimentos.** Os pagamentos feitos pela própria conta são ignorados de propósito (na verificação de 2026-11-27 a conta só
  tinha compras e assinaturas).
- **Não há "Importar movimentações"** na conexão Mercado Pago, como já há no Asaas (spec 009) e no Sicoob (spec 010).

Compras, Pix, transferências, saques, taxas e estornos não aparecem. O saldo da conta no sistema não bate com o do Mercado Pago e faltam despesas na DRE.

Há ainda uma falha possível no aviso automático (webhook), vista na leitura do código e **não observada na prática**: a separação entre recebimento e compra, feita na
importação de histórico, não existe no aviso automático. Se o Mercado Pago avisar sobre uma compra feita pela própria conta, ela entra como **receita**.

## Histórias de usuário
- Como titular, quero importar o extrato da conta Mercado Pago de um período sem baixar arquivo.
- Como titular, quero que recebimentos e taxas sejam resolvidos sozinhos e revisar só o resto.
- Como titular, quero que o saldo da conta no sistema bata com o do Mercado Pago.
- Como titular, quero que uma compra minha nunca vire receita.

## Comportamento esperado

### Importar
1. Numa conexão Mercado Pago com chave de API há a ação **"Importar movimentações"**: o titular escolhe o **período** (máx. 12 meses) e a **conta** (da empresa da conexão).
2. O Mercado Pago gera o extrato como um relatório, que leva alguns minutos: a tela mostra "preparando", permite sair e retomar ou cancelar, e importa quando fica pronto.
3. Cada movimentação que altera o saldo vira **uma linha** na Conciliação Bancária daquela conta, com data, valor, descrição e tipo da lista única (spec 008).
   Tipo desconhecido entra como "Outros": **nenhuma linha é descartada**.
4. Linhas anteriores à data de início da conta são ignoradas. O resumo mostra: novas, já importadas, resolvidas sozinhas, a classificar e ignoradas.
5. Reimportar o mesmo período, ou um sobreposto, não repete linha nem lançamento.
6. Se o período já tiver linhas vindas de arquivo (PDF, OFX, CSV) na mesma conta, a tela avisa **antes de gravar** e oferece desfazer aquela importação (como no Sicoob).
7. A importação pode ser desfeita, como as demais (spec 010).
8. "Importar histórico" continua existindo, para o que ainda está **a receber**. Pode ser usado antes ou depois, sem duplicar.

### Resolvido sozinho (há certeza)
9. Recebimento já no sistema (aviso automático ou "Importar histórico"): a linha é ligada a ele, sem criar outro.
10. Recebimento que ainda não está no sistema: a receita é criada e ligada à linha.
11. Taxas cobradas pelo Mercado Pago: ligadas à taxa já lançada ou criadas como despesa de taxas de meios de pagamento. Mesmo quando o Mercado Pago mostrar o
    recebimento já descontado, o sistema registra a receita cheia e a taxa, e o efeito no saldo é o do Mercado Pago.
12. As regras do titular (spec 008) valem nas linhas que sobram.

### Fica na fila de revisão
13. Compras, assinaturas, Pix enviado, transferências, saques, bloqueios, contestações e estornos sem cobrança conhecida, com o tipo sugerido.
    Onde o Mercado Pago informar para quem foi, a linha mostra o nome.

### Conferir o saldo
14. A tela da conta mostra o saldo do sistema na data da última linha e, quando o relatório informar o saldo, o do Mercado Pago e a diferença (como na 008).

### Aviso automático
15. Um aviso do Mercado Pago sobre um pagamento **feito pela própria conta** não cria receita nem estorno. A compra entra pelo extrato e vai para a fila.

## Critérios de aceite
- [ ] CA1: importar um período cria uma linha por movimentação; contagem, soma das entradas e soma das saídas conferem com o extrato mostrado no Mercado Pago, **incluindo** compras e Pix enviados.
- [ ] CA2: reimportar o mesmo período, ou um sobreposto, resulta em 0 linhas e 0 lançamentos novos.
- [ ] CA3: um recebimento já no sistema é ligado a ele; um aviso automático ou "Importar histórico" posterior não duplica.
- [ ] CA4: cada taxa aparece uma única vez como despesa, e o recebimento menos a taxa é igual ao que entrou no saldo.
- [ ] CA5: compra, Pix enviado e transferência ficam na fila até o titular decidir (salvo regra dele).
- [ ] CA6: com a fila vazia e o saldo inicial correto, a diferença entre o saldo do sistema e o do Mercado Pago é R$ 0,00.
- [ ] CA7: linhas anteriores à data de início da conta não entram.
- [ ] CA8: nada é pago, transferido, estornado nem alterado em cobranças no Mercado Pago; chave inválida ou relatório que falha mostra mensagem clara e permite tentar de novo.
- [ ] CA9: nomes e textos das linhas não saem para IA externa; o log não os guarda; CPF, CNPJ e dados bancários de terceiros não são armazenados.
- [ ] CA10: testes automáticos cobrem tipos, ligação com recebimentos, taxas, repetição e relatório ainda em preparo, com respostas de exemplo.
- [ ] CA11: um aviso automático de pagamento feito pela própria conta não cria lançamento (teste automático).
- [ ] CA12: havendo linhas de arquivo na mesma conta e período, a tela avisa antes de gravar.
- [ ] CA13: desfazer a importação remove as linhas; lançamentos que já existiam continuam.

## Fora de escopo
- Movimentar dinheiro, criar ou alterar cobranças e webhooks.
- Importação agendada ou automática.
- Abrir fatura de cartão de crédito compra a compra.
- Conta Mercado Pago do perfil **Pessoal**: só a da empresa por enquanto (hoje o Pessoal não tem a tela Integrações).
- Apagar receitas erradas já criadas por aviso automático (se existirem, o titular exclui à mão).
- Marcar devolução de compra como estorno na categoria da despesa: é a spec 014.

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade), nº 3 (chave cifrada), nº 4 (idempotência), nº 5 (dinheiro `NUMERIC`), nº 6 (testes), nº 8 (sem jargão), nº 10 (conta real).
- **Exceção ao "só leitura":** pedir o relatório exige criar uma configuração de relatório e o próprio relatório na conta Mercado Pago. Não mexe em dinheiro,
  mas grava algo na conta. **Aprovada pelo usuário em 2026-12-28.**
- Se precisar de migration, será só aditiva e aplicada **manualmente** no Supabase antes da publicação.
- Relatórios reais e chaves **nunca** entram no repositório.

## Pontos para o plan (não são perguntas ao usuário)
- Fonte candidata: relatório de [dinheiro em conta](https://www.mercadopago.com.br/developers/en/docs/reports/account-money/introduction) (`/v1/account/settlement_report`), descrito como os movimentos que afetaram o saldo.
  O de [liberações](https://www.mercadopago.com.br/developers/en/docs/additional-content/reports/released-money/introduction) traz saldo por linha e pode servir para a conferência.
- A documentação cita saque e Pix de saída (`payout`), mas **não confirma** que compras com saldo aparecem, nem informa período máximo, histórico disponível ou limite de consultas
  (nova busca em 2026-12-28, por resumos; sem ler as páginas inteiras). Não encontrei campo com o nome do destinatário.
  **A primeira tarefa do plano é gerar um relatório real e conferir**; se não cobrir o CA1, parar e rever a spec.
- Reaproveitar a execução em passos e a camada de extrato da 009 (`statementRunner.ts`), o aviso de arquivo e o desfazer da 010.
- `mapMercadoPagoPayment` já separa recebimento de compra pelo `collector_id`; o caminho do aviso automático (`adapters/mercadopago.ts`) não faz essa checagem.
- "Importar movimentações" hoje só aparece para Asaas e Sicoob (`IntegrationsHubView.tsx`).

## Perguntas abertas
Nenhuma.

## Decisões do usuário (2026-12-28)
1. **Autorizado** criar a configuração de relatório e gerar relatórios na conta Mercado Pago (sem operação com dinheiro e sem agendamento).
2. Entra **só a conta da empresa**, por enquanto.
3. As compras saem do **saldo** da conta: têm que aparecer na importação (CA1).
4. Hoje não usa cofrinho.

## Registro de verificação
(preenchido por `/sdd-verify`: critério, resultado, evidência, data)
