# Plan 013 — Categoria de refeições e tela de categorias das empresas

- **Status:** em-andamento
- **Spec:** `specs/013-categorias-empresas/spec.md` (aprovada em 2026-12-27)
- **Criado em:** 2026-12-27
- **Aprovado em:** 2026-12-27

## Abordagem
Três partes pequenas, sobre o que já existe:

1. **Banco:** a `0013` faz as empresas novas nascerem com a 4.4 e a garante nas existentes. A tabela
   `categories` não muda.
2. **Regras:** `createCategory` e `updateCategory` passam a valer também para as empresas, com as
   proteções e a validação do nome.
3. **Tela:** a lista de categorias do Pessoal vira um componente único, usado nos dois espaços. Nas
   empresas, entra como a aba "Plano de contas" de "Cadastros & Hierarquia Flexível".

Listas e DRE não precisam de código novo: elas já mostram toda subcategoria ativa da empresa, e a DRE
agrupa pelo tipo.

Descartado:
- tela separada no menu: mais navegação para um cadastro pouco usado;
- travar as proteções no banco (gatilho ou GRANT por coluna): quem grava direto pela API é o próprio
  titular, nos próprios dados, e o Pessoal já funciona assim;
- índice único por nome: nomes repetidos são barrados na tela, sem risco de a migration falhar.

## Arquivos afetados
- `supabase/migrations/0013_categoria_refeicoes.sql` (novo) e `supabase/tests/0013_test.sql` (novo).
- `src/modules/core/repository.ts`
  - 4.4 em `DEFAULT_CATEGORY_TREE` (modo de demonstração);
  - `createCategory`: aceita empresa (grupos 1.0 a 6.0) e Pessoal (grupos de hoje);
  - `updateCategory`: nas empresas, recusa desativar categoria padrão e alterar os grupos 7.0 e 8.0;
  - nas empresas, criar e renomear validam o nome (repetido, CPF/CNPJ, nome do Cofre).
- `src/modules/core/categoryRules.ts` (novo): grupos editáveis, o que cada categoria permite e a
  validação do nome, em funções puras.
- `src/modules/vault/anonymizer.ts`: só passa a exportar os padrões de CPF e CNPJ.
- `src/modules/settings/CategoryGroups.tsx` (novo): a lista por grupo, tirada de
  `PersonalSettingsView.tsx` sem mudar a aparência no Pessoal.
- `src/modules/settings/PersonalSettingsView.tsx`: passa a usar o componente.
- `src/modules/settings/HierarchySettingsView.tsx`: aba "Plano de contas" (só nas empresas), com escolha
  da empresa.
- `src/App.tsx`: passa as categorias para a tela.
- `src/modules/integrations/statementRules.ts`: regra aprendida que aponta para categoria desativada
  deixa de ser aplicada (hoje aplicaria).
- `docs/architecture.md`: onde estão as regras do plano de contas.

Reaproveitar: `createCategory`/`updateCategory` e a lista de `PersonalSettingsView.tsx`,
`verifyZeroLeakage` (`src/modules/vault/anonymizer.ts`), `fetchWorkspaceSnapshot` (já traz o Cofre).

## Banco de dados
`0013_categoria_refeicoes.sql`, idempotente:
- `CREATE OR REPLACE FUNCTION seed_default_categories_for_company`, a partir da versão da `0010`, com a
  4.4 (`is_system = TRUE`);
- `INSERT … ON CONFLICT (company_id, code) DO NOTHING` da 4.4 nas empresas com `kind = 'business'`. Na
  empresa atual não insere nada, porque a 4.4 já foi cadastrada.

Sem tabela, coluna, política ou GRANT novos. **Aplicação:** pelo SQL Editor, antes da publicação; eu
aplico com o seu ok, depois de testar em banco descartável.

A migration da spec 005, ainda não implementada, passa a ser `0014`.

## Contratos (API / tipos)
Sem rota nova. `createCategory` e `updateCategory` mantêm a assinatura. Em `categoryRules.ts`:
- `editableGroupCodes(kind)`;
- `categoryPermissions(category, parent, kind)` → `{ rename, toggle }`;
- `categoryNameError(name, others, vaultEntries)` → mensagem em pt-BR ou `null`.

## Riscos e mitigação
- **Nome do Cofre bloqueando nome comum** (conta chamada "Caixa" impede "Caixa pequeno"): é o mesmo
  critério da leitura de comprovantes, que hoje desligaria a IA nesse caso; a mensagem mostra qual termo
  barrou.
- **Categoria própria em uma só empresa:** na DRE consolidada, o mesmo código com nomes diferentes em
  empresas diferentes aparece em linhas separadas. É o esperado; hoje há uma empresa.
- **Mudança visível no Pessoal** ao extrair o componente: o teste do Pessoal continua valendo e a tela é
  conferida no cfo.
- **Renomear categoria padrão** não afeta a classificação automática, que usa o código. A leitura de
  comprovantes por IA recebe o nome novo.

## Rollback
Código: reverter os commits. Banco: restaurar a função da `0010`. A 4.4 só pode ser apagada enquanto
nenhum lançamento a usar; com lançamentos, ela fica.

## Estratégia de teste
| Critério | Automático (`npm test`) | No cfo |
|---|---|---|
| CA1, CA2 | `0013_test.sql` em Postgres descartável, aplicada duas vezes | consulta de leitura; empresa nova só no teste |
| CA3 | — | 4.4 nas três listas |
| CA4 | DRE com despesa na 4.4 | com o primeiro lançamento real na 4.4 |
| CA5, CA7 | criar, desativar e reativar; regra aprendida ignora desativada | criar "teste", conferir nas listas, desativar |
| CA6 | renomear mantém o código | renomear a categoria de teste |
| CA8 | recusas por categoria padrão e grupos 7.0/8.0 | botões ausentes na tela |
| CA9 | repetido, CPF, CNPJ, nome do Cofre | tentar um nome repetido |

A categoria de teste criada no cfo fica desativada ao fim, porque não há exclusão pela tela; se você
preferir, eu a apago pelo banco, com o seu ok.
