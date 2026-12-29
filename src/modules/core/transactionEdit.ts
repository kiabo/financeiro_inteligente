/** Spec 008: correção de um lançamento já gravado: categoria, competência, descrição e, nas entradas, estorno (spec 014). */

export interface TransactionEditInput {
  category_id: string | null;
  competence_date: string;
  description: string;
  /** Só vão para o banco quando informados (spec 014) */
  is_reversal?: boolean;
  reversal_of_id?: string | null;
  product_service_id?: string | null;
  project_id?: string | null;
}

const REVERSAL_FIELDS = ['is_reversal', 'reversal_of_id', 'product_service_id', 'project_id'] as const;

/** Valida e devolve exatamente as colunas que podem ser gravadas (lista explícita, sem sobras). */
export function buildTransactionEdit(input: TransactionEditInput): TransactionEditInput {
  const description = input.description.trim().slice(0, 240);
  if (description.length < 2) throw new Error('Informe uma descrição válida.');

  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.competence_date);
  const date = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!date || date.toISOString().slice(0, 10) !== input.competence_date) {
    throw new Error('Informe uma data de competência válida.');
  }

  const extras = Object.fromEntries(REVERSAL_FIELDS.filter((f) => input[f] !== undefined).map((f) => [f, input[f]]));
  return { category_id: input.category_id || null, competence_date: input.competence_date, description, ...extras };
}
