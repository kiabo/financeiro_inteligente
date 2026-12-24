/** Spec 008 (CA10): leituras com mais de 1.000 linhas chegam completas. */
import { fetchAllRows } from '../pagination';

interface TestResult {
  name: string;
  passed: boolean;
  details: string;
}

/** Imita o PostgREST: devolve a faixa pedida, limitada ao teto de linhas do servidor. */
function fakeTable(total: number, maxRows: number) {
  const rows = Array.from({ length: total }, (_, id) => ({ id }));
  return async (from: number, to: number) => ({ data: rows.slice(from, Math.min(to + 1, from + maxRows)), error: null });
}

export async function runPaginationTests(): Promise<TestResult[]> {
  const results: TestResult[] = [];
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      results.push({ name, passed: true, details: '' });
    } catch (err) {
      results.push({ name, passed: false, details: err instanceof Error ? err.message : String(err) });
    }
  };
  const complete = async (total: number, maxRows: number) => {
    const { data, error } = await fetchAllRows(fakeTable(total, maxRows));
    if (error) throw new Error(error.message);
    const ids = new Set((data ?? []).map((r) => r.id));
    if (data?.length !== total || ids.size !== total) throw new Error(`esperava ${total}, veio ${data?.length} (${ids.size} distintos)`);
  };

  await check('2.500 lançamentos chegam completos, sem repetir (CA10)', () => complete(2500, 1000));
  await check('exatamente 1.000 e tabela vazia', async () => {
    await complete(1000, 1000);
    await complete(0, 1000);
  });
  await check('teto do servidor menor que a página não corta o resultado', () => complete(1200, 500));
  await check('erro em uma página é devolvido, sem resultado parcial', async () => {
    const { data, error } = await fetchAllRows(async (from: number) =>
      from === 0 ? { data: [{ id: 1 }], error: null } : { data: null, error: { message: 'falhou' } }
    );
    if (data !== null || error?.message !== 'falhou') throw new Error('devia devolver só o erro');
  });
  return results;
}
