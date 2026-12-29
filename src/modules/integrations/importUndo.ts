/**
 * O que o "Desfazer importação" vai apagar e o que vai manter (spec 010). Função pura.
 * Segue a mesma regra da função `undo_statement_import` do banco (migrations 0015 e 0016):
 * só saem, e só se pedido, os lançamentos **criados** pela importação (anotados nela, com ou sem linha, ou ligados
 * como criados) que não estejam ligados também a linha de outra importação (nem tenham o par, entre empresa e
 * Pessoal, nessa situação).
 */

export interface UndoTransaction {
  id: string;
  cross_movement_id: string | null;
  description: string;
  amount: number;
  /** Data de pagamento ou de vencimento */
  date: string;
}

export interface UndoLink {
  item_id: string;
  transaction_id: string;
  origin: 'linked' | 'created';
}

export interface UndoPlan {
  /** Criados pela importação: saem se o titular pedir */
  deletable: UndoTransaction[];
  /** O outro lado de um movimento entre empresa e Pessoal, que sai junto */
  pairs: UndoTransaction[];
  /** Criados por ela, mas usados em outra importação: ficam */
  keptShared: UndoTransaction[];
  /** Já existiam e só foram ligados: ficam, como estiverem */
  keptExisting: UndoTransaction[];
}

export function planImportUndo(input: {
  /** ids das linhas desta importação */
  itemIds: ReadonlySet<string>;
  /** Todas as ligações dos lançamentos envolvidos, inclusive de outras importações */
  links: readonly UndoLink[];
  /** Anotados pela importação como criados por ela (spec 015) */
  recordedIds: ReadonlySet<string>;
  /** Lançamentos ligados, os anotados e os pares deles */
  transactions: readonly UndoTransaction[];
}): UndoPlan {
  const byId = new Map(input.transactions.map((t) => [t.id, t]));
  const mine = input.links.filter((l) => input.itemIds.has(l.item_id));
  const createdIds = new Set([...input.recordedIds, ...mine.filter((l) => l.origin === 'created').map((l) => l.transaction_id)]);
  const usedElsewhere = new Set(input.links.filter((l) => !input.itemIds.has(l.item_id)).map((l) => l.transaction_id));

  const groupOf = (t: UndoTransaction): UndoTransaction[] =>
    input.transactions.filter((g) => g.id === t.id || (t.cross_movement_id !== null && g.cross_movement_id === t.cross_movement_id));

  const plan: UndoPlan = { deletable: [], pairs: [], keptShared: [], keptExisting: [] };
  const pairs = new Map<string, UndoTransaction>();
  for (const id of createdIds) {
    const t = byId.get(id);
    if (!t) continue;
    const group = groupOf(t);
    if (group.some((g) => usedElsewhere.has(g.id))) {
      plan.keptShared.push(t);
    } else {
      plan.deletable.push(t);
      for (const g of group) if (!createdIds.has(g.id)) pairs.set(g.id, g);
    }
  }
  plan.pairs = [...pairs.values()];
  for (const id of new Set(mine.map((l) => l.transaction_id))) {
    const t = byId.get(id);
    if (t && !createdIds.has(id) && !pairs.has(id)) plan.keptExisting.push(t);
  }
  return plan;
}
