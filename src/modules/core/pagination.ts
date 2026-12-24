/**
 * O Supabase corta cada consulta num teto de linhas (1.000 por padrão). Sem paginar, saldos e totais
 * calculados no navegador ficariam errados em silêncio (spec 008, CA10).
 *
 * A consulta passada precisa ter ordem estável (inclua `.order('id')`), senão as páginas podem se sobrepor.
 */
const PAGE_SIZE = 1000;

export async function fetchAllRows<Row, Err extends { message: string }>(
  page: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: Err | null }>
): Promise<{ data: Row[] | null; error: Err | null }> {
  const rows: Row[] = [];
  // Só para na página vazia: o teto do servidor pode ser menor que o tamanho pedido
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    if (!data || data.length === 0) return { data: rows, error: null };
    rows.push(...data);
  }
}
