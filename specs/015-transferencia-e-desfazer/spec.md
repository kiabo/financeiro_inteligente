# Spec 015 — Dinheiro transferido não vira receita; desfazer reconhece o que a importação criou

- **Status:** concluído
- **Criada em:** 2026-12-29
- **Aprovada em:** 2026-12-29 ("aprovo a spec 015")
- **Responsável pela aprovação:** usuário

## Problema
Dois defeitos vistos na verificação da spec 011:

1. **Dinheiro transferido vira receita.** "Importar movimentações" deixa na fila o dinheiro que entra no Mercado Pago por transferência ou Pix de outro banco.
   Já o **aviso automático** e o **"Importar histórico"** criam uma receita. Se o titular manda dinheiro da própria empresa para o Mercado Pago, o faturamento aumenta sem ter havido venda.
2. **Desfazer não reconhece a venda criada.** Quando "Importar movimentações" (Mercado Pago ou Asaas) cria uma venda, o "Desfazer importação" a mostra como
   "já existia" e não permite apagá-la. A taxa criada junto pode ser apagada, e aí fica a venda sem a taxa.

## Histórias de usuário
- Como titular, quero que só venda vire receita sozinha.
- Como titular, quero que desfazer uma importação consiga apagar tudo o que ela criou.

## Comportamento esperado

### Dinheiro transferido (Mercado Pago)
1. Aviso automático e "Importar histórico" passam a seguir a mesma regra de "Importar movimentações": **transferência, Pix de outro banco e dinheiro adicionado à conta
   não criam lançamento**, nem receita a receber, nem estorno.
2. O aviso fica registrado como ignorado, com o motivo em português. No "Importar histórico", entra na contagem de ignorados.
3. Esse dinheiro continua aparecendo em "Importar movimentações", na fila, para o titular classificar.
4. **Vendas** (link, QR Code, maquininha, assinatura) continuam virando receita como hoje.

### Desfazer importação (Mercado Pago e Asaas)
5. Lançamento que a importação **criou** (venda, taxa ou outro) aparece na lista dos criados por ela e pode ser apagado junto, se o titular marcar a opção.
6. Lançamento que **já existia** e foi só ligado continua na lista dos que ficam, como hoje.
7. Apagando e importando o mesmo período de novo, a venda volta, uma vez só.

## Consequência a aceitar
O Mercado Pago não informa se o dinheiro que veio de outro banco é seu ou de um cliente. Com o item 1, **um cliente que pagar por transferência ou Pix por chave deixa de
virar receita na hora**: ele aparece quando você usar "Importar movimentações" (que é manual), e você o classifica como receita.
Quem paga por link, QR Code ou maquininha não é afetado.

## Critérios de aceite
- [x] CA1: um aviso automático de dinheiro transferido para a conta não cria lançamento e fica registrado como ignorado, com o motivo.
- [x] CA2: "Importar histórico" não cria lançamento para dinheiro transferido e o conta como ignorado.
- [x] CA3: uma venda continua virando receita (e taxa, se houver) pelo aviso e pelo "Importar histórico".
- [x] CA4: no desfazer, a venda criada por "Importar movimentações" aparece como criada por ela; marcando a opção, saem a venda e a taxa.
- [x] CA5: no desfazer, o lançamento que já existia antes da importação continua, mesmo com a opção marcada.
- [x] CA6: depois de desfazer apagando, importar de novo recria a venda uma única vez.
- [x] CA7: CA4 a CA6 valem no Mercado Pago e no Asaas.
- [x] CA8: testes automáticos cobrem a regra de transferência no aviso e no histórico, e a marcação de "criado" nas duas importações.

## Fora de escopo
- Corrigir sozinho o que já está gravado: receitas erradas o titular exclui à mão; importações **já feitas** continuam mostrando as vendas como "já existia".
- "Importar histórico" ler a consulta instável do Mercado Pago várias vezes, como "Importar movimentações" faz.
- Sicoob e extrato em arquivo (não passam por esse caminho).
- Dinheiro transferido no Asaas: o "Importar histórico" dele lê só cobranças.

## Restrições e princípios aplicáveis
- Constituição nº 4 (idempotência), nº 6 (testes), nº 8 (sem jargão), nº 10 (dados reais com cautela).
- Se o plano precisar de migration, será só aditiva e aplicada no Supabase **antes** da publicação.
- A verificação usa conta de teste "ZZ Teste", apagada depois. Avisos automáticos (CA1) e venda com taxa podem ficar só em teste automático.

## Perguntas abertas
Nenhuma. Em 2026-12-29 o usuário aceitou a consequência acima.

## Registro de verificação
Verificado em **2026-12-29** no cfo, com as chaves reais (só leitura) e uma conta de teste "ZZ Teste 015" com início em 01/03, apagada depois junto com tudo o que recebeu.
Ao final: 7 contas como antes e os 38 lançamentos reais do Asaas iguais (26 recebimentos, 12 taxas).

| CA | Resultado | Evidência |
|---|---|---|
| 1 | ok só em teste | nenhum aviso de transferência chegou durante a verificação |
| 2 | ok | "Importar histórico" de 12 meses: 16 transferências e 27 compras ignoradas, com o motivo |
| 3 | ok | o mesmo "Importar histórico" criou a única venda (R$ 110); venda com taxa e aviso automático: só teste |
| 4 | ok | Mercado Pago: a venda criada apareceu em "Criados por ela" e saiu. Asaas: 75 e 209 lançamentos criados, vendas e taxas, apagados |
| 5 | ok no Mercado Pago | a venda vinda do histórico ficou em "já existiam", sem opção de apagar. Asaas: só teste |
| 6 | ok | a venda voltou uma vez (Mercado Pago); março do Asaas reimportado recriou as vendas |
| 7 | ok, com ressalva | CA4 e CA6 nos dois; CA5 no Asaas só em teste |
| 8 | ok | 451 testes; `supabase/tests/0016_test.sql` num Postgres descartável |

O Asaas foi testado só com período anterior a 27/10, porque há vendas reais dele a partir dessa data e importar numa conta de teste poderia movê-las.
