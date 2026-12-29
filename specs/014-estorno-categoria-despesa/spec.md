# Spec 014 — Estorno na categoria da despesa original

- **Status:** em-andamento
- **Criada em:** 2026-12-28
- **Aprovada em:** 2026-12-28
- **Responsável pela aprovação:** usuário

## Problema

Uma entrada só pode receber categoria de receita ou de movimentação financeira. A devolução de um pagamento não
consegue ficar na categoria da despesa que ela anula.

Exemplo real (conta Sicoob, 09/12/2026): saída de R$ 23,20 para "99 Tecnologia LTDA" em 5.2 (Fretes, Logística e
Viagens Comerciais) e entrada de R$ 23,20 "CRÉDITO DEVOLUÇÃO PIX", sem categoria.

Efeito hoje: entrada sem categoria é somada na **Receita Bruta** da DRE. A devolução aumenta a receita e a
despesa continua inteira.

## Histórias de usuário

- Como titular, quero marcar uma devolução como estorno e escolher a categoria da despesa, para o gasto ficar certo.
- Como titular, quero apontar qual despesa foi devolvida, para a categoria vir preenchida.

## Comportamento esperado

### Marcar como estorno
- Em **Editar lançamento** e em **criar lançamento a partir da Conciliação**, toda entrada tem a opção
  "É estorno de uma despesa".
- Marcada, a lista de categorias passa a mostrar as de despesa: deduções, custos diretos, despesas fixas e
  variáveis, investimentos e despesas financeiras. Movimentação financeira (7.x) não aparece.
- Estorno exige categoria.
- Desmarcada, tudo funciona como hoje.
- Vale para empresas e para o Pessoal.
- Não aparece em transferência nem em movimento entre empresa e Pessoal.
- Na lista de lançamentos, a entrada leva a identificação "Estorno".

### Vincular à despesa original (opcional)
- Com a opção marcada, o titular pode escolher a despesa original entre as saídas da mesma empresa, com data até a
  do estorno. As de mesmo valor e mesmo favorecido aparecem primeiro.
- Ao escolher, categoria, produto e projeto são copiados da despesa. A categoria pode ser trocada.
- A cópia acontece nesse momento: mudar a despesa depois não muda o estorno.
- Estorno parcial é aceito, e uma despesa pode ter mais de um. A soma dos estornos vinculados não pode passar do
  valor da despesa.
- Excluir a despesa mantém o estorno, com a categoria, e desfaz o vínculo.

### Como o estorno entra nas contas
| Onde | Efeito |
|---|---|
| DRE e totais por categoria | Reduz a categoria de despesa; não soma na receita |
| Rankings (empresa, produto, projeto) e resultado do projeto | Reduz o custo; não soma na receita |
| Saúde Financeira e CFO Virtual | Seguem a DRE |
| Sugestão de base de imposto sobre faturamento | Não entra na base |
| Fluxo & Lançamentos (cartões de Entradas e Saídas) | Abate das Saídas |
| Saldo das contas, extrato e conciliação | Entrada normal |

O estorno conta na própria data (competência ou pagamento, conforme o regime). Se for o único movimento da
categoria no período, o total dela fica negativo.

## Critérios de aceite

- [ ] CA1 — A devolução de R$ 23,20 pode ser salva como estorno em 5.2.
- [ ] CA2 — Em dezembro, a compra e a devolução somadas dão zero em 5.2.
- [ ] CA3 — A Receita Bruta de dezembro não inclui os R$ 23,20 (cai esse valor em relação a hoje).
- [ ] CA4 — O saldo do Sicoob em 28/12/2026 continua R$ 663,50.
- [ ] CA5 — A linha do extrato conciliada com a devolução continua conciliada.
- [ ] CA6 — Ao criar pela Conciliação, a opção de estorno aparece em linha de entrada e grava o mesmo resultado.
- [ ] CA7 — Ao escolher a despesa original, a categoria vem preenchida.
- [ ] CA8 — Vincular estornos que somem mais que a despesa é recusado com mensagem clara.
- [ ] CA9 — Entradas sem a marcação têm as mesmas categorias e os mesmos totais de hoje.
- [ ] CA10 — Rankings, projeto e base de imposto não contam o estorno como receita (teste automático).
- [ ] CA11 — Nos cartões de Entradas e Saídas, o estorno abate as Saídas e o resultado não muda (teste automático).

## Fora de escopo

- O caso inverso: devolver dinheiro a um cliente (redução de receita).
- Detectar o par despesa/devolução sozinho.
- Regras do extrato que marquem estorno automaticamente.
- Opção de estorno em "Registrar Lançamento" (manual) e na leitura de comprovantes. Dá para criar e depois editar.

## Restrições e princípios aplicáveis

- Constituição 2, 5, 6 e 9: isolamento por tenant, `NUMERIC`, regra de cálculo com teste, mudança reversível.
- **Há migration** (guardar a marca de estorno e o vínculo): só acrescenta colunas, não altera dados. Precisa estar
  aplicada no Supabase antes da publicação.
- Gravação com lista explícita de colunas (GRANT por coluna).

## Decisões do usuário (2026-12-28)

1. Nos cartões de Entradas e Saídas, o estorno **abate as Saídas**. O resultado do período não muda.
2. Devolução em mês diferente da compra conta **no mês da devolução**; a competência pode ser editada.

## Registro de verificação
(preenchido por `/sdd-verify`: critério, resultado, evidência, data)
