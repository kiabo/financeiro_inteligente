/** Spec 008: correção de um lançamento já gravado. Só categoria, competência e descrição. */

export interface TransactionEditInput {
  category_id: string | null;
  competence_date: string;
  description: string;
}

/** Valida e devolve exatamente as colunas que podem ser gravadas (lista explícita, sem sobras). */
export function buildTransactionEdit(input: TransactionEditInput): TransactionEditInput {
  const description = input.description.trim().slice(0, 240);
  if (description.length < 2) throw new Error('Informe uma descrição válida.');

  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.competence_date);
  const date = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!date || date.toISOString().slice(0, 10) !== input.competence_date) {
    throw new Error('Informe uma data de competência válida.');
  }

  return { category_id: input.category_id || null, competence_date: input.competence_date, description };
}
