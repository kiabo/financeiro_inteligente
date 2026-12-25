# Spec 012 — Contas pessoais separadas das empresas

- **Status:** concluído
- **Criada em:** 2026-12-24
- **Aprovada em:** 2026-12-24
- **Responsável pela aprovação:** usuário

## Problema
O titular quer cuidar também das próprias finanças, sem que elas interfiram nas empresas. Hoje toda conta pertence a uma empresa, o cadastro de empresa exige CNPJ
e a visão de todas as empresas soma tudo: um cadastro "pessoal" entraria na DRE, nos totais e nas análises das empresas.

## Histórias de usuário
- Como titular, quero ter um perfil **Pessoal**, com CPF, com as minhas contas, cartões, empréstimos e investimentos.
- Como titular, quero categorias próprias de pessoa física.
- Como titular, quero que o dinheiro que passa entre empresa e pessoal seja declarado uma vez e apareça certo nos dois lados.
- Como titular, quero ver Empresas e Pessoal sempre separados.
- Como titular, quero que o CFO virtual analise também as minhas finanças pessoais.

## Comportamento esperado
1. Cada login tem **o seu** perfil Pessoal, visível só para quem está logado. Família e contas conjuntas não entram.
2. Ele tem contas, cartão, empréstimos, investimentos, lançamentos e conciliação, como uma empresa (vale o modelo da spec 008).
3. Categorias de pessoa física (por exemplo: rendas, moradia, mercado, saúde, educação, transporte, lazer, impostos, financeiro), editáveis.
4. Há duas visões, **Empresas** (como hoje, sem o Pessoal) e **Pessoal**, que não se somam. O Pessoal nunca entra na DRE, nos totais nem na saúde financeira das empresas.
5. O Pessoal fica **fora** dos resumos e alertas por e-mail e WhatsApp e do acesso de ferramentas externas de IA (MCP).
6. Movimentos entre os dois lados são declarados uma vez:

| O que aconteceu | Na empresa | No Pessoal |
|---|---|---|
| Pró-labore | Despesa | Renda |
| Distribuição de lucros | Saída fora da DRE | Renda |
| Aporte ou empréstimo do titular à empresa (e devolução) | Fora da DRE | Fora do resultado |
| A empresa paga uma conta pessoal | Pró-labore ou distribuição, à escolha | Renda e a despesa na categoria certa |
| O titular paga uma despesa da empresa | Despesa na empresa | Aporte ou empréstimo, fora do resultado |

7. O CFO virtual do próprio sistema pode analisar o Pessoal, com os mesmos tokens analíticos, em análise separada da das empresas. CPF e nomes nunca vão à IA.

## Critérios de aceite
- [x] CA1: criar o perfil Pessoal com CPF válido, com contas e categorias de pessoa física.
- [x] CA2: lançamentos pessoais não alteram DRE, totais, fluxo nem saúde financeira das empresas, inclusive na visão de todas as empresas.
- [x] CA3: cada linha da tabela produz os dois lados com uma única declaração; excluir ou corrigir não deixa um lado sobrando.
- [x] CA4: importar o extrato dos dois lados não duplica a movimentação entre eles.
- [x] CA5: nenhum dado do Pessoal aparece em e-mail, WhatsApp ou MCP.
- [x] CA6: o CFO virtual analisa o Pessoal sem receber CPF nem nomes, e não o mistura nas análises das empresas.

## Fora de escopo
- Família, contas conjuntas e acesso de outras pessoas.
- Declaração de imposto de renda.
- Total geral somando empresas e pessoal.
- Importação automática de fontes novas (usa as da 008–011).

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade), nº 2 (isolamento), nº 6 (regra com teste), nº 9 (reversível), nº 10 (dados reais).
- Depende da spec 008. Vem **antes** da 009 (Asaas).

## Perguntas abertas
Nenhuma.

## Decisões do usuário
**2026-12-24**
- O perfil é só para o titular.
- O CFO virtual pode analisar as finanças pessoais.
- Prioridade antes do Asaas (009).
- O Pessoal não se confunde com a empresa: visões sempre separadas (entendido como sem total geral).
- Fora dos resumos por e-mail e WhatsApp e do MCP.
- A conta pessoal é só de quem está logado (hoje o banco já só mostra a cada login os próprios dados).

## Registro de verificação
2026-12-24, publicado em `main` (deploy ok). `tsc`, 291 testes e build passaram. No cfo foi conferido só o que não exige criar dados:
a visão Empresas segue com os dados de antes, a Conciliação abre, e a visão Pessoal pede a criação do perfil (menu com CFO Virtual).
**Nenhum critério está marcado**: todos dependem de um perfil Pessoal no cfo, que o usuário cria (o agente não digita CPF).

| CA | Situação no cfo | Evidência até aqui (fora do cfo) |
|---|---|---|
| CA1 | pendente | demonstração local: perfil, conta corrente, cartão, investimento e categoria nova |
| CA2 | pendente | demonstração local: lançamentos e parcela no Pessoal não mudaram saldos nem totais das empresas; teste automático |
| CA3 | pendente | testes (uma linha da tabela por caso, gatilhos em Postgres descartável); demonstração local: pró-labore nos dois lados e exclusão sem sobra |
| CA4 | pendente | teste automático; a importação de extrato não existe na demonstração local |
| CA5 | pendente | testes de MCP, agenda, alerta e resumo semanal |
| CA6 | pendente | teste do contexto enviado à IA; nenhuma análise real foi pedida |

### 2026-12-25: verificação no cfo (perfil Pessoal criado pelo usuário)
`tsc`, 291 testes e build passaram. Dados de teste marcados "ZZ Teste", ainda **não apagados**.

| CA | Resultado | Evidência no cfo |
|---|---|---|
| CA1 | ok | perfil `PES_01` com 3 contas (`CTA_14` a `CTA_16`) e categorias de pessoa física |
| CA2 | ok | após despesa pessoal de R$ 1,11, saldo, projetado e DRE das empresas idênticos; após os movimentos, a DRE deu R$ 1.079,85, o calculado só com as pontas da empresa |
| CA3 | parcial | os 8 tipos da tabela declarados uma vez, com os dois lados e saldos como o calculado; correção de data refletiu na outra ponta. Falta a exclusão |
| CA4 | ok | extratos fictícios dos dois lados: linhas reconhecidas como exatas, um movimento declarado pela própria linha, nada duplicado (Pessoal 11, empresa 10 lançamentos) |
| CA5 | parcial | MCP real só devolve a empresa, inclusive com despesa pessoal em aberto. Falta conferir um envio real de e-mail/WhatsApp |
| CA6 | pendente | contexto auditado na tela só tem `PES_01` e `CTA_14` a `CTA_16`, sem nome, CPF, banco ou empresa. A análise não rodou: 4 respostas 503 do provedor de IA |

**Defeito encontrado:** trocar entre Empresas e Pessoal com a Conciliação aberta mantém a conta do outro lado: o seletor mostra uma conta pessoal e a lista traz as linhas da empresa. Recarregar a página contorna. Ver T18.

### 2026-12-25 (fechamento): todos os critérios ok
| CA | Resultado | Evidência no cfo |
|---|---|---|
| CA3 | ok | 9 movimentos excluídos só pelo lado Pessoal levaram todas as pontas da empresa |
| CA5 | ok | com uma despesa da empresa e uma pessoal vencendo no dia, o e-mail real trouxe só a da empresa; o MCP também. O WhatsApp falhou por a conexão da Evolution estar fechada: a mensagem é a mesma do e-mail, mas não foi vista chegar |
| CA6 | ok | a análise do Pessoal rodou (4 recomendações) só com tokens no envio e não aparece no histórico das empresas |

T18 publicada (`43020c1`) e conferida: a troca de lado com a Conciliação aberta mostra só o lado escolhido.
Dados de teste apagados (lançamentos pela tela; os 2 extratos fictícios pelo editor SQL), com autorização do usuário. Empresas voltaram a R$ 11.473,73 e o Pessoal a R$ 0,00.
As 4 recomendações do Pessoal, geradas sobre o cenário de teste, permanecem no histórico.

