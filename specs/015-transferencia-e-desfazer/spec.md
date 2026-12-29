# Spec 015 — Dinheiro transferido não vira receita; desfazer reconhece o que a importação criou

- **Status:** aprovado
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
- [ ] CA1: um aviso automático de dinheiro transferido para a conta não cria lançamento e fica registrado como ignorado, com o motivo.
- [ ] CA2: "Importar histórico" não cria lançamento para dinheiro transferido e o conta como ignorado.
- [ ] CA3: uma venda continua virando receita (e taxa, se houver) pelo aviso e pelo "Importar histórico".
- [ ] CA4: no desfazer, a venda criada por "Importar movimentações" aparece como criada por ela; marcando a opção, saem a venda e a taxa.
- [ ] CA5: no desfazer, o lançamento que já existia antes da importação continua, mesmo com a opção marcada.
- [ ] CA6: depois de desfazer apagando, importar de novo recria a venda uma única vez.
- [ ] CA7: CA4 a CA6 valem no Mercado Pago e no Asaas.
- [ ] CA8: testes automáticos cobrem a regra de transferência no aviso e no histórico, e a marcação de "criado" nas duas importações.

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
(preenchido por `/sdd-verify`: critério, resultado, evidência, data)
