# Spec 009 — Asaas: movimentações da conta

- **Status:** concluído
- **Criada em:** 2026-12-25
- **Aprovada em:** 2026-12-25
- **Responsável pela aprovação:** usuário

## Problema
A importação do Asaas (spec 004) traz só as **cobranças** (receita bruta e taxa). A conta Asaas também se move por transferências, Pix enviado, pagamento de contas, antecipações,
tarifas, estornos e outras operações que o sistema não vê. Por isso o saldo da conta no sistema não bate com o do Asaas e faltam despesas na DRE.

A spec 008 já criou o modelo (extrato em duas camadas, classificação, fila de revisão, transferências e regras). Falta trazer o **extrato da conta Asaas** para dentro dele.

## Histórias de usuário
- Como titular, quero importar o extrato da minha conta Asaas de um período sem baixar arquivo.
- Como titular, quero que o que é certo (recebimento de cobrança e taxa) seja resolvido sozinho, e revisar só o resto.
- Como titular, quero saber para quem foi cada transferência e o que foi cada conta paga, para classificar.
- Como titular, quero que o saldo da conta no sistema bata com o do Asaas.

## Comportamento esperado

### Importar
1. Numa conexão Asaas com chave de API, há a ação **"Importar movimentações"**: o titular escolhe o **período** (máx. 12 meses) e a **conta** (da empresa da conexão).
2. A importação roda em lotes, com progresso, pode ser cancelada e retomada, e **só lê** dados do Asaas.
3. Cada movimentação do extrato vira **uma linha** na Conciliação Bancária daquela conta, com data, valor, descrição e tipo de operação da lista única (spec 008).
4. Tipo que o sistema não conhece entra como "Outros" e vai para a fila: **nenhuma linha é descartada**.
5. Linhas anteriores à data de início da conta são ignoradas. O resumo mostra: linhas novas, já importadas, resolvidas sozinhas, a classificar e ignoradas.
6. Reimportar o mesmo período, ou um período sobreposto, não repete linha nem lançamento.
7. A ação "Importar histórico" (cobranças, spec 004) continua: é ela que traz o que ainda está **a receber**. As duas podem ser usadas em qualquer ordem, assim como o webhook, sem duplicar.

### Resolvido automaticamente (há certeza)
8. **Recebimento de cobrança já no sistema** (importada, por webhook): a linha é ligada a ela e a receita fica paga. Não cria outra.
9. **Recebimento de cobrança que ainda não está no sistema:** a receita é criada, com o cliente como contraparte, e ligada à linha.
10. **Taxas cobradas pelo Asaas** (da cobrança, de transferência, de Pix, de notificação, tarifas): ligadas à taxa já lançada ou criadas como despesa de taxas de meios de pagamento.
11. Regras do titular (spec 008) continuam valendo nas linhas que sobram.

### Fica na fila de revisão
12. **Transferências e Pix enviados:** a linha mostra o nome de quem recebeu. O titular decide: transferência para uma conta própria, despesa (com categoria), pró-labore, distribuição de lucros, empresa ↔ Pessoal etc. (opções da 008 e da 012).
13. **Pagamento de contas:** a linha mostra a descrição e a empresa emissora do boleto, quando o Asaas informa. O titular escolhe a categoria ou liga a um lançamento existente.
14. **Cartão de débito Asaas:** cada compra ou saque sai direto do saldo da conta (não há conta de cartão nem fatura) e vai para a fila, sugerida como "Compra" ou "Saque"; as tarifas e o IOF do cartão seguem o item 10.
    **Demais operações** (bloqueios, créditos e débitos avulsos, estornos sem cobrança conhecida): fila, com o tipo sugerido.
15. Um estorno ou chargeback de cobrança conhecida aparece com a sugestão pronta; o titular confirma.

### Antecipações
16. A antecipação **não é receita nova**: a receita continua sendo a da cobrança. O crédito antecipado e a sua quitação posterior movimentam o saldo, fora da DRE; a **taxa de antecipação** é despesa financeira. As três são resolvidas sozinhas.

### Conferir o saldo
17. A tela da conta mostra o saldo do Asaas na data da última linha importada, o saldo do sistema nessa data e a diferença (como na 008).
18. A tela mostra também o saldo do Asaas **na véspera da data de início** da conta (quando o período a alcança), para o titular conferir o saldo inicial. O sistema não o altera sozinho.

## Critérios de aceite
- [x] CA1: importar um período do Asaas cria uma linha por movimentação do extrato; contagem, soma das entradas e soma das saídas conferem com o extrato do painel do Asaas.
- [x] CA2: reimportar o mesmo período, ou um sobreposto, resulta em 0 linhas e 0 lançamentos novos.
- [x] CA3: o recebimento de uma cobrança já importada ou recebida por webhook é ligado a ela (que fica paga), sem lançamento novo; um webhook que chegue depois também não duplica.
- [x] CA4: o recebimento de uma cobrança ausente do sistema cria uma única receita; importar depois o histórico de cobranças não cria outra.
- [x] CA5: cada taxa do extrato aparece uma única vez como despesa, inclusive quando a taxa da cobrança já tinha sido importada.
- [x] CA6: numa antecipação, a DRE mostra a receita da cobrança uma vez e a taxa de antecipação como despesa financeira; o crédito e a quitação ficam fora da DRE e o saldo confere.
- [x] CA7: transferência, Pix enviado e pagamento de conta ficam na fila até o titular decidir (salvo regra dele), mostrando o favorecido ou emissor quando o Asaas informa.
- [x] CA8: uma movimentação de tipo desconhecido entra como "Outros" na fila e conta para o saldo depois de classificada.
- [x] CA9: com a fila vazia e o saldo inicial correto, a diferença entre o saldo do sistema e o do Asaas é R$ 0,00.
- [x] CA10: linhas anteriores à data de início da conta não entram.
- [x] CA11: a importação só faz consultas ao Asaas; chave sem permissão ou inválida mostra mensagem clara; falha no meio permite retomar sem perder nem repetir.
- [x] CA12: nomes de favorecidos, emissores e textos das linhas não saem para IA externa; o log da importação não os guarda e documentos (CPF/CNPJ) e dados bancários de terceiros não são armazenados.
- [x] CA13: testes automáticos cobrem tipos do extrato, ligação com cobranças, taxas, antecipação, repetição e paginação, com respostas de exemplo.

## Fora de escopo
- Escrever no Asaas ou movimentar dinheiro; alterar webhooks.
- Importação agendada ou automática.
- Lançamentos futuros ou agendados (o extrato só traz o que já mexeu no saldo).
- Usar arquivo (OFX/CSV) **e** API na mesma conta e período: não há cruzamento entre as duas fontes.
- Cartão de crédito ou pré-pago do Asaas (o titular usa só o de débito); se aparecerem no extrato, vão para a fila como qualquer outra linha.
- Mercado Pago (spec 011) e bancos por arquivo (spec 010).

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade), nº 3 (chave cifrada), nº 4 (idempotência), nº 5 (dinheiro `NUMERIC`), nº 6 (testes), nº 10 (conta Asaas **real**: somente leitura).
- Se precisar de migration, será só aditiva e aplicada **manualmente** no Supabase antes da publicação.

## Pontos para o plan (não são perguntas ao usuário)
- Fonte: `GET /v3/financialTransactions` (até 100 por página; traz `value`, `balance`, `type`, `date`, `description` e ids de cobrança, transferência, antecipação e boleto). Favorecido: `GET /v3/transfers/{id}`; emissor: `GET /v3/bill/{id}`.
- A documentação não informa: limite de histórico, ordenação padrão, se as datas do filtro são inclusivas, nem o sinal de `value` em todos os tipos. Conferir com a conta real (só leitura).
- A lista de tipos do Asaas é longa e pode crescer: mapear para `operationTypes.ts` com padrão "Outros".
- Cota de 25.000 consultas por 12 h; os detalhes de transferência e boleto são uma consulta por item.
- Idempotência pela `id` da movimentação (`line_key`); ligação com cobranças por `paymentId` (`external_source/ref/role`).
- A regra de ligação automática hoje não existe no servidor (só a resolução pelo navegador, `resolve_statement_line`): definir onde roda.

## Perguntas abertas
Nenhuma.

## Decisões do usuário
**2026-12-25**
- Recebimento de cobrança que não está no sistema: a receita é criada sozinha.
- Todas as taxas do Asaas (inclusive tarifas e notificações) entram sozinhas em "Taxas de Meios de Pagamento e Gateways"; a de antecipação é despesa financeira.
- Antecipações: vale o tratamento do item 16 (convém confirmar com o contador).
- Cartão Asaas usado: **débito**.

## Registro de verificação
(preenchido por `/sdd-verify`: critério, resultado, evidência, data)

**Fechada em 2026-12-27:** o titular aceitou o teste automático como evidência do que não ocorreu no período
ou não dá para provocar em produção (CA3, CA4, CA7, CA8, CA11 e CA12). Os 343 testes passam.

**2026-12-25, no cfo** (`301ee70`). Importação real pela tela, conta Asaas, 2026-11-27 a 2026-12-25, e reimportação de 2026-11-01 a 2026-12-25.
Conferido no banco (só leitura), contra o extrato consultado direto na API do Asaas, e nas telas Conciliação, Fluxo & Lançamentos e DRE. `npx tsc --noEmit`, `npm test` (329/329) e build passaram.

| Critério | Resultado | Evidência | O que falta |
|---|---|---|---|
| CA1 | ok (2026-12-27) | 103 linhas = 103 movimentações da API, mesmos ids, somas iguais; o titular conferiu com o painel do Asaas | — |
| CA2 | ok | reimportação sobreposta: 0 linhas novas, 103 já importadas, nenhum lançamento novo ou alterado | nada |
| CA3 | ok (teste automático aceito pelo titular, 2026-12-27) | os 14 recebimentos ligaram-se a receitas existentes e pagas; nenhuma receita nova nem chave repetida | — |
| CA4 | ok (teste automático aceito pelo titular, 2026-12-27) | teste automático | — |
| CA5 | ok | 36 linhas de taxa, cada uma com uma despesa de mesmo valor; 12 taxas já importadas passaram a pagas sem repetir | nada |
| CA6 | ok | DRE de dezembro: receita das cobranças uma vez, taxa de antecipação em 8.2, 7.5 fora; sistema + fila = saldo do Asaas | nada |
| CA7 | ok (teste automático aceito pelo titular, 2026-12-27) | 27 compras no cartão ficaram na fila; transferência e Pix por teste automático | — |
| CA8 | ok (teste automático aceito pelo titular, 2026-12-27) | teste automático | — |
| CA9 | ok (2026-12-27) | no cfo, conta Asaas: 0 a classificar, banco R$ 362,83 = sistema R$ 362,83, diferença R$ 0,00 (extrato até 2026-12-25) | — |
| CA10 | ok | 112 movimentações anteriores à data de início ficaram de fora; nenhuma linha anterior gravada | nada |
| CA11 | ok (teste automático aceito pelo titular, 2026-12-27) | testes (só `GET`, chave recusada, retomada); a importação real concluiu sem erro | — |
| CA12 | ok (teste automático aceito pelo titular, 2026-12-27) | nenhuma linha ou lançamento com CPF/CNPJ; execuções sem erros registrados; contexto de IA por teste automático | — |
| CA13 | ok | `npm test`: 329/329, com respostas de exemplo | nada |
