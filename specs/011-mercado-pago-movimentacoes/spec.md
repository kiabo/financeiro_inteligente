# Spec 011 — Mercado Pago: movimentações da conta

- **Status:** concluído
- **Criada em:** 2026-12-27
- **Atualizada em:** 2026-12-29 (fonte trocada para a consulta direta de pagamentos)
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
2. A importação consulta os pagamentos da conta e termina em instantes; se for interrompida, dá para retomar ou cancelar.
3. Cada movimentação que altera o saldo **e que a consulta devolve** vira **uma linha** na Conciliação Bancária daquela conta, com data, valor, descrição e tipo da lista única (spec 008).
   Tipo desconhecido entra como "Outros". O que foi pago com cartão de crédito ou boleto não altera o saldo e não vira linha.
4. Linhas anteriores à data de início da conta são ignoradas. O resumo mostra: novas, já importadas, resolvidas sozinhas, a classificar e ignoradas.
5. Reimportar o mesmo período, ou um sobreposto, não repete linha nem lançamento.
6. Se o período já tiver linhas vindas de arquivo (PDF, OFX, CSV) na mesma conta, a tela avisa **antes de gravar** e oferece desfazer aquela importação (como no Sicoob).
7. A importação pode ser desfeita, como as demais (spec 010).
8. "Importar histórico" continua existindo, para o que ainda está **a receber**. Pode ser usado antes ou depois, sem duplicar.

### Resolvido sozinho (há certeza)
9. Recebimento já no sistema (aviso automático ou "Importar histórico"): a linha é ligada a ele, sem criar outro.
10. **Venda** que ainda não está no sistema: a receita é criada e ligada à linha.
11. Taxas cobradas pelo Mercado Pago numa venda: a receita fica cheia, a taxa vira despesa de taxas de meios de pagamento e o efeito no saldo é o do Mercado Pago.
12. As regras do titular (spec 008) valem nas linhas que sobram.

### Fica na fila de revisão
13. Compras, assinaturas, Pix enviado, transferências e estornos sem cobrança conhecida, com o tipo sugerido.
    **Dinheiro que entra vindo de outro banco** (transferência ou Pix por chave, por exemplo da própria empresa) não vira receita sozinho: vai para a fila.
    Onde o Mercado Pago informar para quem foi (nas compras, a descrição), a linha mostra.

### Conferir o saldo
14. A consulta não informa o saldo do Mercado Pago: o titular compara o saldo do sistema com o do aplicativo.
    Movimentos que a consulta não traz são lançados à mão.

### Aviso automático
15. Um aviso do Mercado Pago sobre um pagamento **feito pela própria conta** não cria receita nem estorno. A compra entra pelo extrato e vai para a fila.

## Critérios de aceite
- [x] CA1: importar um período cria uma linha por movimentação que a consulta devolve, **incluindo** compras e Pix enviados, com os valores do extrato mostrado no Mercado Pago (IOF incluído).
- [x] CA2: reimportar o mesmo período, ou um sobreposto, resulta em 0 linhas e 0 lançamentos novos.
- [x] CA3: uma venda já no sistema é ligada a ela; um aviso automático ou "Importar histórico" posterior não duplica.
- [x] CA4: cada taxa de venda aparece uma única vez como despesa, e a venda menos a taxa é igual ao que entrou no saldo.
- [x] CA5: compra, Pix enviado e transferência (inclusive dinheiro que entra de outro banco) ficam na fila até o titular decidir (salvo regra dele).
- [ ] CA6: (retirado em 2026-12-29: a consulta direta não informa o saldo do Mercado Pago.)
- [x] CA7: linhas anteriores à data de início da conta não entram.
- [x] CA8: o sistema só lê: nada é criado, pago, transferido nem alterado no Mercado Pago; chave inválida ou consulta que falha mostra mensagem clara e permite tentar de novo.
- [x] CA9: nomes e textos das linhas não saem para IA externa; o log não os guarda; CPF, CNPJ, e-mail e dados bancários de terceiros não são armazenados.
- [x] CA10: testes automáticos cobrem tipos, ligação com vendas, taxas e repetição, com respostas de exemplo.
- [x] CA11: um aviso automático de pagamento feito pela própria conta não cria lançamento (teste automático).
- [x] CA12: havendo linhas de arquivo na mesma conta e período, a tela avisa antes de gravar.
- [x] CA13: desfazer a importação remove as linhas; lançamentos que já existiam continuam.

## Fora de escopo
- Movimentar dinheiro, criar ou alterar cobranças e webhooks.
- Importação agendada ou automática.
- Abrir fatura de cartão de crédito compra a compra.
- Conta Mercado Pago do perfil **Pessoal**: só a da empresa por enquanto (hoje o Pessoal não tem a tela Integrações).
- Apagar receitas erradas já criadas por aviso automático (se existirem, o titular exclui à mão).
- Marcar devolução de compra como estorno na categoria da despesa: é a spec 014.

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade), nº 3 (chave cifrada), nº 4 (idempotência), nº 5 (dinheiro `NUMERIC`), nº 6 (testes), nº 8 (sem jargão), nº 10 (conta real).
- A integração **só lê**. No teste de 2026-12-28 foram criados uma configuração de relatório (sem agendamento) e alguns relatórios na conta; o sistema não os usa.
- Se precisar de migration, será só aditiva e aplicada **manualmente** no Supabase antes da publicação.
- Respostas reais e chaves **nunca** entram no repositório.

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
5. **2026-12-29:** usar a **consulta direta de pagamentos** em vez do relatório ("consulta direta"), sabendo que no teste ela trouxe 19 de 20 movimentos
   (faltou um Pix pago por QR, lançado à mão) e que não informa o saldo do Mercado Pago.

## Registro de verificação
Verificado em **2026-12-29** no cfo, com a chave real (só leitura) e uma conta de teste "ZZ Teste MP" com início em 01/03, apagada depois junto com tudo o que ela recebeu. A conta real não foi alterada: começa em 27/11 e não há movimento depois de 24/10.

| CA | Resultado | Evidência |
|---|---|---|
| 1 | ok, com ressalva | 26 linhas de março a outubro; maio, junho e outubro iguais ao extrato do Mercado Pago. A consulta devolve às vezes só parte (ver abaixo) e não traz o Pix pago por QR de 30/07 |
| 2 | ok | reimportação: 0 novas, 26 já importadas |
| 3 | ok | venda já lançada foi ligada ao reimportar; um só lançamento no banco. Aviso e "Importar histórico" depois: só teste automático |
| 4 | ok só em teste | a única venda real não tem taxa |
| 5 | ok | 25 linhas na fila: compras, Pix enviado e dinheiro de outro banco |
| 6 | retirado | |
| 7 | ok | 18 ignoradas, todas anteriores ao início da conta de teste |
| 8 | ok | só `GET` (testes); mensagem de chave recusada e retomada: só teste automático |
| 9 | ok | linhas sem CPF, CNPJ ou e-mail; nenhum texto das linhas no log do servidor |
| 10 | ok | testes `mercadoPagoClient`, `mercadoPagoMapper` e `mercadoPagoRunner` |
| 11 | ok | teste "compra da própria conta e estorno de compra são ignorados" |
| 12 | ok | com um OFX fictício na conta, a janela avisou e desfez |
| 13 | ok, com ressalva | as 26 linhas saíram e o lançamento ligado ficou. A venda **criada pela importação** também fica, e a janela diz que ela "já existia" (igual no Asaas) |

**Consulta instável:** no mesmo mês a busca devolveu ora 5, ora 9 pagamentos. Cada página passou a ser lida 15 vezes e juntada; depois disso a importação trouxe tudo o que 30 leituras por mês mostram.

**Fora do escopo, vistos:** o aviso automático e "Importar histórico" ainda tratam dinheiro recebido de outro banco como receita; "Importar histórico" lê a consulta uma vez só. Estorno não foi visto em dado real.
