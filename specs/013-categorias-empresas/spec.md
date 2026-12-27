# Spec 013 — Categoria de refeições e tela de categorias das empresas

- **Status:** concluído
- **Criada em:** 2026-12-27
- **Aprovada em:** 2026-12-27
- **Responsável pela aprovação:** usuário

## Problema
O plano de contas das empresas não tem onde lançar refeições e alimentação: as despesas fixas vão só
de 4.1 a 4.3. Isso apareceu ao classificar as compras no cartão de débito do Asaas (spec 009).

Além disso, nas empresas o titular não consegue criar nem ajustar categorias. Só o espaço Pessoal tem
essa tela (spec 012), então cada categoria nova depende de uma alteração no sistema.

**Adiantado em 2026-12-27**, a pedido do titular: a 4.4 já foi cadastrada no banco para a empresa
existente (EMP_01) e aparece na Conciliação do cfo. Falta o que está abaixo, inclusive fazer as empresas
novas nascerem com ela.

## Histórias de usuário
- Como titular, quero lançar refeições numa categoria própria para vê-las separadas na DRE.
- Como titular, quero criar, renomear e desativar categorias das empresas sem depender de ninguém.

## Comportamento esperado

### Categoria 4.4
"4.4 Refeições e Alimentação", despesa operacional, dentro de "4.0 Despesas Fixas" (na DRE, o grupo das
despesas operacionais fixas, junto de 4.1 a 4.3). Existe em todas as empresas já cadastradas e nas que
forem criadas depois. O Pessoal não muda: ele tem o seu próprio plano de contas.

Ela aparece:
- em Fluxo & Lançamentos, ao criar e ao editar um lançamento de saída;
- na Conciliação, ao classificar uma linha de saída;
- na DRE Gerencial, como linha própria dentro de Despesas Fixas, quando houver valor no período ou no
  período comparado (como as demais categorias).

### Tela de categorias (avaliação)
**Recomendação: incluir nesta spec.** O Pessoal já tem criação, renomeação e desativação de categorias,
então o caminho é conhecido e o custo adicional é pequeno. Sem a tela, a próxima categoria exige nova
alteração no sistema.

Em "Cadastros & Hierarquia Flexível", um bloco "Plano de contas", com escolha da empresa e a lista por
grupo:
- **Criar** categoria nos grupos 1.0 a 6.0. O código é o próximo livre do grupo, e o tipo vem do grupo.
- **Renomear** qualquer categoria desses grupos, inclusive as padrão.
- **Desativar e reativar** as categorias criadas pelo titular. Desativada, ela deixa de ser oferecida em
  lançamentos novos, e os lançamentos antigos continuam com ela, também na DRE.

Ficam protegidos, porque o sistema depende deles para classificar sozinho (taxas, transferências, juros,
antecipação):
- as categorias padrão não podem ser desativadas;
- os grupos 7.0 (Movimentação Financeira) e 8.0 (Resultado Financeiro) aparecem só para leitura;
- código, grupo e tipo não mudam, para não reescrever a DRE de meses anteriores;
- não há exclusão.

### Privacidade
O nome da categoria pode ser enviado à IA externa na leitura de comprovantes. Por isso, a tela recusa
nome com CPF, CNPJ ou nome protegido pelo Cofre, e explica o motivo.

## Critérios de aceite
- [x] CA1: cada empresa cadastrada tem exatamente uma "4.4 Refeições e Alimentação", de despesa fixa, e
  o Pessoal não recebe essa categoria.
- [x] CA2: uma empresa criada depois já nasce com a 4.4.
- [x] CA3: a 4.4 é oferecida ao criar e editar lançamento em Fluxo & Lançamentos e ao classificar na
  Conciliação.
- [x] CA4: uma despesa paga na 4.4 aparece na DRE Gerencial na linha 4.4, dentro de Despesas Fixas, e o
  total do grupo e o resultado mudam no mesmo valor.
- [x] CA5: o titular cria uma categoria pela tela; ela recebe o próximo código do grupo e aparece nas
  listas e na DRE como a 4.4.
- [x] CA6: renomear uma categoria muda o nome nas listas e na DRE, inclusive nos lançamentos antigos, e a
  classificação automática continua usando-a.
- [x] CA7: uma categoria criada pelo titular pode ser desativada e reativada; desativada, não é oferecida
  em lançamentos novos e os antigos continuam com ela.
- [x] CA8: a tela não permite desativar categoria padrão, alterar os grupos 7.0 e 8.0, mudar código ou
  tipo, nem excluir.
- [x] CA9: não é possível ter duas categorias com o mesmo nome na mesma empresa, nem nome com CPF, CNPJ
  ou nome protegido pelo Cofre; a tela explica o motivo.

## Fora de escopo
- Mudar o plano de contas do Pessoal.
- Criar grupos novos, reordenar, mover categoria de grupo ou excluir.
- Sugerir a 4.4 automaticamente por fornecedor, comprovante ou regra de extrato.
- Reclassificar lançamentos que já existem.

## Restrições e princípios aplicáveis
- Constituição nº 1 (privacidade): nomes de categoria seguem para a IA na leitura de comprovantes.
- Constituição nº 2 e nº 9: isolamento por titular e mudança reversível.
- A 4.4 nas empresas exige uma alteração no banco (Supabase), que o plano vai detalhar.

## Perguntas abertas
Nenhuma. Decididas pelo titular em 2026-12-27:
1. A tela entra nesta spec.
2. Categoria nova vale só na empresa escolhida.
3. Vale-refeição de funcionários continua em 4.1; a 4.4 é para refeições fora da folha.

## Registro de verificação
Verificado em 2026-12-27, no cfo com `main` publicada; `tsc`, 343 testes e build passando.

| Critério | Resultado | Evidência |
|---|---|---|
| CA1 | ok | consulta no banco: EMP_01 com uma 4.4; PES_01 sem nenhuma |
| CA2 | ok | `0013_test.sql` em Postgres descartável (empresa nova nasce com a 4.4) e função conferida em produção; nenhuma empresa nova foi criada no cfo |
| CA3 | ok | cfo: 4.4 em novo lançamento, em edição e na Conciliação |
| CA4 | ok | cfo, DRE de dezembro: 4.4 com R$ 152,69 reais em Despesas Fixas (390,17 = 237,48 + 152,69) |
| CA5 | ok | cfo: categoria de teste criada como 4.5 e oferecida nas três listas; na DRE, por teste automático (a de teste não tem lançamento) |
| CA6 | ok | cfo: nome novo nas três listas, mesmo código; DRE com lançamento antigo, por teste automático |
| CA7 | ok | cfo: desativada sai da lista e reativada volta; lançamentos antigos e regra aprendida, por teste automático |
| CA8 | ok | cfo: padrão sem "Desativar", grupos 7.0 e 8.0 sem botões nem criação, sem excluir nem trocar código ou tipo |
| CA9 | ok | cfo: recusados nome repetido (sem acento), CPF e nome do Cofre, com o motivo; CNPJ por teste automático |

A categoria de teste "4.5 Teste renomeado" foi apagada do banco em 2026-12-27, com o ok do titular; não tinha
lançamentos, regras nem subcategorias.
