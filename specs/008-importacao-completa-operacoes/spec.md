# Spec 008 — Importação completa das operações financeiras (visão geral e regras)

- **Status:** concluído
- **Criada em:** 2026-11-27
- **Atualizada em:** 2026-12-24 (conversa sobre os modelos de consolidação)
- **Aprovada em:** 2026-12-24
- **Responsável pela aprovação:** usuário

## Problema
A importação da spec 004 traz só **cobranças e pagamentos recebidos** (receita bruta + taxa da cobrança). O dinheiro de uma conta no Asaas, no Mercado Pago ou num banco se move por muito mais:
transferências (entre contas próprias e para terceiros), pagamento de contas, Pix enviado, saques, taxas que não são de cobrança, estornos e chargebacks, compras, fatura de cartão,
empréstimos e aplicações. Sem isso, o saldo e o resultado no sistema **não batem** com a realidade.

A Conciliação Bancária atual não resolve sozinha: cria só receita ou despesa (nunca transferência, o que infla a DRE quando as duas contas são importadas), não lê o saldo informado
pelo extrato, casa apenas uma linha com um lançamento e pode duplicar linhas de arquivos sem identificador com períodos sobrepostos.

## Por que esta spec é só a visão geral
O tema é grande e a dificuldade central é que **a mesma entrada de dinheiro pode aparecer duas vezes** (cobrança paga e linha do extrato) e **a mesma transferência pode aparecer nas duas pontas**.
Esta spec fixa o modelo e as regras; a importação de cada fonte vira uma spec própria depois (ver "Divisão sugerida").

## Histórias de usuário
- Como titular, quero que o saldo de cada conta no sistema bata com o saldo no provedor ou no banco.
- Como titular, quero ver transferências, pagamentos, taxas e estornos como lançamentos próprios, classificados.
- Como titular, ao declarar que uma linha é transferência, quero informar a outra conta e ver a movimentação também nela, sem lançar duas vezes.
- Como titular, quero decidir caso a caso como tratar dinheiro entre empresas e sócios.
- Como titular, quero tratar o cartão de crédito como uma conta, sem abrir a fatura compra a compra.
- Como titular, quero que reimportar não duplique nada.
- Como titular, quero importar de qualquer banco, não só do Asaas e do Mercado Pago.

## Modelo: duas camadas
1. **Extrato:** cada linha da fonte é guardada como veio.
2. **Lançamentos:** cada linha é **ligada** a um ou mais lançamentos (ou marcada como ignorada), por regra automática ou por decisão do titular.

A automação age só quando há certeza (mesmo identificador de pagamento, taxa do provedor, regra que o titular aprovou). O resto vai para uma **fila de revisão** com sugestão pronta, e a decisão pode virar regra.

## Comportamento esperado (regras gerais)

### Casamento e duplicidade
1. **A fonte da verdade do caixa é o extrato.**
2. Uma linha que corresponde a um lançamento existente (cobrança importada **ou digitado à mão**) é ligada a ele e não cria outro.
3. Uma linha pode ser ligada a mais de um lançamento (depósito que soma cobranças; parcela separada em principal e juros).
4. **Idempotência** pelo identificador da operação na fonte, independente de conta e de conexão. Para arquivos sem identificador (parte dos CSV, PDF), períodos sobrepostos também não podem duplicar.

### Datas e ponto de partida
5. **Competência** = data do extrato, editável pelo titular. Lançamentos que já têm competência não a perdem ao serem ligados.
6. Cada conta tem **a sua data de início e o seu saldo inicial** (já existe, spec 003). Linhas anteriores à data são ignoradas. Por execução, o limite da 004 continua: 12 meses.

### Transferências
7. Ao declarar uma linha como transferência, o titular **informa a outra conta**. O sistema grava **um** lançamento, que sai de uma e entra na outra, fora da DRE.
8. Quando o extrato da outra conta chegar, a linha correspondente casa com esse lançamento (valor, data próxima, contraparte) e não cria outro.
9. A outra conta precisa estar cadastrada no sistema. Enquanto a linha não é classificada, ela fica na fila de revisão e não altera o saldo (a diferença aparece na tela).

### Classificação
10. **Tipos de operação** reconhecidos: recebimento de cobrança, taxa, estorno/chargeback, transferência, pagamento de conta/boleto, Pix enviado, saque, compra, tarifa da conta,
    antecipação, empréstimo, aplicação/resgate, rendimento, ajuste/outros.
11. O que não casar com regra fica "a classificar". Compras são despesa por padrão, mas o titular decide caso a caso (pagamento de conta, assinatura, insumo, reembolso, participação nos lucros etc.).
12. Nenhum dado identificável vai a IA externa (tokens analíticos).

### Entre empresas e sócios (escolha caso a caso)
| Escolha | Entra na DRE? |
|---|---|
| Transferência, empréstimo ou aporte entre empresas | Não |
| Uma empresa paga despesa de outra | Sim, na empresa dona da despesa |
| Pró-labore | Sim, como despesa |
| Distribuição de lucros aos sócios | Não |
| Participação nos lucros a funcionários | Sim, como despesa |

O tratamento contábil deve ser conferido com o contador.

### Cartão de crédito
O cartão funciona com **limite garantido por dinheiro investido**: carrega-se antes o valor que serve de garantia do limite, gasta-se no cartão e a fatura vence depois.
Se a fatura não for paga, o valor é descontado do investimento.

13. São duas contas: o **cartão** (tipo que já existe), com saldo negativo enquanto a fatura está em aberto, e o **investimento** que garante o limite.
14. Carregar a garantia é transferência para o investimento, fora da DRE. O rendimento é receita financeira.
15. A fatura **não é aberta compra a compra**: a despesa é registrada na conta do cartão, dividida em **poucas categorias**. Sem esse registro, o gasto do cartão sumiria da DRE.
16. Pagar a fatura é transferência da conta pagadora para o cartão, que volta a zero.
17. Se não for paga, o desconto é transferência do investimento para o cartão; multa e juros são despesa financeira.

### Empréstimos e aplicações
18. Parcela de empréstimo separa **principal** (fora da DRE) de **juros e encargos** (despesa financeira).
19. Aplicação e resgate são transferências; o rendimento é receita financeira.

### Saldo e operação
20. A tela mostra, por conta, a diferença entre o saldo do sistema e o saldo informado pela fonte (quando ela informa) e quantas linhas faltam classificar.
21. Fontes sem API entram por **arquivo** (OFX/CSV/PDF), na Conciliação Bancária; fontes com API entram por consulta, como na 004.
22. Importação sob demanda, em lotes, com progresso, retomável e só leitura. A conta Asaas é real: nada é escrito no provedor.

## Divisão sugerida
Cada item vira uma spec própria, nesta ordem, **depois** de aprovada esta visão geral:
- **008 (esta):** modelo de duas camadas, tipos, regras de casamento, transferências, classificação e fila de revisão.
- **009 — Asaas:** movimentações da conta (recebimentos, taxas, transferências, pagamento de contas, antecipações).
- **010 — Bancos por arquivo:** C6 e Sicoob (OFX/CSV) pela Conciliação.
- **011 — Mercado Pago:** movimentações da conta, incluindo compras (que a 004 ignora de propósito).

## Critérios de aceite
Verificáveis nesta spec (o modelo e as regras); os de cada fonte ficam nas specs 009–011.
- [x] CA1: existe uma classificação única de tipos de operação, documentada e testada, usada por todas as fontes.
- [x] CA2: uma linha que corresponde a uma cobrança já importada ou a um lançamento manual **não** cria lançamento novo.
- [x] CA3: reimportar o mesmo extrato, ou um arquivo com período sobreposto, resulta em 0 lançamentos duplicados.
- [x] CA4: declarar uma linha como transferência e informar a outra conta cria **um** lançamento, visível nas duas contas, sem alterar a DRE; importar depois o extrato da outra conta não cria outro.
- [x] CA5: linhas sem classificação aparecem na fila de revisão e não entram na DRE.
- [x] CA6: cada escolha da tabela "Entre empresas e sócios" produz o efeito na DRE indicado.
- [x] CA7: registrar uma fatura em categorias e quitá-la (pela conta pagadora ou pelo desconto da garantia) deixa o cartão zerado e a despesa uma única vez na DRE.
- [x] CA8: numa parcela de empréstimo, só juros e encargos entram na DRE.
- [x] CA9: com a fila de revisão vazia, a diferença entre o saldo do sistema e o da fonte é 0.
- [x] CA10: os saldos continuam corretos com mais de 1.000 lançamentos.
- [x] CA11: nenhum dado identificável (nomes de contrapartes, documentos) sai para IA externa.

## Fora de escopo
- Escrever ou movimentar dinheiro nas fontes (só leitura).
- Abrir a fatura do cartão compra a compra.
- Controle de quanto uma empresa deve à outra (necessário, mas em fase posterior).
- Open Finance (por enquanto não).
- Contabilidade em partidas dobradas.
- Importação contínua/agendada (pode virar spec futura).

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade), nº 3 (segredos), nº 4 (idempotência), nº 5 (dinheiro `NUMERIC`), nº 6 (regra de negócio com teste), nº 10 (dados reais com cautela).
- Migrations só aditivas, aplicadas manualmente pelo usuário; conta Asaas real: somente leitura.

## Pontos para o plan (não são perguntas ao usuário)
- Confirmar nas documentações oficiais quais endpoints dão o extrato completo (Asaas: movimentações financeiras; Mercado Pago: relatórios de conta/liberações), com paginação, limites e dados de contraparte.
- A camada de extrato pode partir de `bank_statement_imports` e `reconciliation_items`; o motor de casamento de `reconciliationEngine.ts` hoje é só um para um.
- Reaproveitar a chave por pagamento (`external_source/ref/role`) e acrescentar uma chave de operação.
- O navegador carrega `transactions` sem paginar (`repository.ts`); o padrão do Supabase limita a 1.000 linhas (conferir a configuração do projeto). Resolver antes da primeira importação grande.
- Hoje um lançamento pertence a uma empresa e sua conta precisa ser dessa empresa: "uma empresa paga despesa de outra" exige desenho próprio.
- Ligar parcelas de empréstimo ao módulo de dívidas existente.

## Perguntas abertas
Nenhuma.

## Decisões do usuário
**2026-11-27**
- Objetivo: saldo **e** DRE corretos.
- Ordem: Asaas, depois C6 e Sicoob.
- Transferências entre contas próprias são sempre transferência.
- Compras: analisar caso a caso.
- Limite de 12 meses por execução.
- Open Finance: por enquanto não.

**2026-12-24**
- Competência pela data do extrato.
- Entre empresas e sócios: o usuário escolhe caso a caso; "PL" é participação nos lucros.
- As empresas usam cartão de crédito; não é preciso abrir a fatura compra a compra; o cartão é tratado como uma conta.
- Existem empréstimos (e aplicações).
- Cada conta tem a sua data de início e o seu saldo inicial.
- O usuário continua digitando lançamentos manuais por enquanto.
- Ao declarar transferência, informar a conta de destino e refletir nela.
- Volume mensal: desconhecido.
- Cartão: limite garantido por dinheiro investido, fatura com vencimento posterior; sem pagamento, desconta do investimento.
- Fatura dividida em poucas categorias.
- Saldo devedor entre empresas: precisa ser acompanhado, mas fica para depois.

## Registro de verificação
Feita em 2026-12-24 no cfo (deploy da `main` com o commit e53ed98 ou posterior), com `tsc`, 252 testes e build verdes.
Cenário: empresas "ZZ Teste A" e "ZZ Teste B", quatro contas, uma dívida e OFX fictícios; tudo apagado ao final, com os saldos reais iguais aos de antes.

| CA | Resultado | Evidência | Data |
|---|---|---|---|
| CA1 | ok | Cada linha importada mostrou o tipo da lista única (Pix enviado, Empréstimo, Transferência, Outros); lista e sugestão cobertas por teste e descritas em `docs/architecture.md`. Só existem fontes por arquivo por enquanto. | 2026-12-24 |
| CA2 | ok | Linha de R$ 150 sugerida como soma de duas receitas manuais e confirmada sem criar outra. Par único com lançamento manual visto no T11. Cobrança vinda de integração **não** foi testada na tela (só por teste automático). | 2026-12-24 |
| CA3 | ok | Mesmo arquivo recusado; período sobreposto: 1 linha nova e 2 já importadas. | 2026-12-24 |
| CA4 | ok | Transferência A → B de R$ 70 fora da DRE; no extrato de B a linha foi ligada ao mesmo lançamento (diferença R$ 0,00). | 2026-12-24 |
| CA5 | ok | Com um Pix de R$ 33 pendente, a diferença foi exatamente -R$ 33,00 e ele não apareceu na DRE. | 2026-12-24 |
| CA6 | ok | DRE de A: pró-labore entrou; distribuição de lucros e empréstimo recebido ficaram fora. Aluguel de B pago por A: -R$ 50 na DRE de B, saldo de B inalterado e sem sugestão no extrato de B. Participação nos lucros (mesma categoria 4.1) só conferida na lista e por teste. | 2026-12-24 |
| CA7 | ok | Fatura de R$ 300 paga pela conta corrente e de R$ 40 descontada da aplicação: cartão R$ 0,00 e cada despesa uma vez na DRE. Soma que não fecha é recusada. | 2026-12-24 |
| CA8 | ok | Parcela de R$ 103,01 paga com R$ 108,01: na DRE só juros (R$ 4) e encargo (R$ 5); principal fora. | 2026-12-24 |
| CA9 | ok | Fila vazia: diferença R$ 0,00 nas três contas importadas. | 2026-12-24 |
| CA10 | ok (aceito pelo usuário) | Só por teste automático (paginação com mais de 1.000). Testar com dados reais exigiria criar e depois apagar mais de 1.000 lançamentos no banco de produção, um a um. Em 2026-12-24 o usuário aceitou o teste automático como evidência. | 2026-12-24 |
| CA11 | ok | "Auditoria de Privacidade" do CFO Virtual, com nome e CPF fictícios no extrato: o conteúdo não tem nome, CPF, textos do extrato nem nomes de empresas e contas, só os códigos. | 2026-12-24 |

Visto também: regra salva na decisão, aplicada na importação seguinte, marcada "Por regra" e desativada pela lista.
