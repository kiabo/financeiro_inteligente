/** Spec 008: o que entra da fonte (sem repetir, a partir da data de início) e a diferença de saldo. */
import { computeAccountBalances } from '../core/repository';
import type { FinancialAccount, Transaction } from '../core/types';
import type { StatementLine } from './reconciliationEngine';

export interface StoredLine {
  line_key?: string | null;
  line_date: string;
  amount: number;
  description: string;
  fit_id: string | null;
}

export const normalizeStatementText = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

/** Sem identificador da fonte, a linha é reconhecida por data, valor e texto. */
const baseKey = (date: string, amount: number, description: string, fitId: string | null) =>
  fitId ? `fit:${fitId}` : `${date}|${amount.toFixed(2)}|${normalizeStatementText(description)}`;

/**
 * Separa as linhas ainda não guardadas. Linhas idênticas no mesmo dia contam uma a uma: se já há
 * duas guardadas e o arquivo traz três, só a terceira é nova.
 */
export function selectNewLines<L extends StatementLine>(
  lines: readonly L[],
  stored: readonly StoredLine[]
): { fresh: Array<L & { lineKey: string }>; skipped: number } {
  const known = new Map<string, number>();
  for (const s of stored) {
    const key = baseKey(s.line_date, s.amount, s.description, s.fit_id);
    known.set(key, (known.get(key) ?? 0) + 1);
  }
  const used = new Set(stored.map((s) => s.line_key).filter(Boolean));
  const seen = new Map<string, number>();
  const fresh: Array<L & { lineKey: string }> = [];

  for (const line of lines) {
    const key = baseKey(line.date, line.amount, line.description, line.fitId);
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    if (nth <= (known.get(key) ?? 0)) continue;
    // Identificador repetido dentro do próprio arquivo é a mesma operação
    if (line.fitId && nth > 1) continue;
    let n = nth;
    while (used.has(`${key}#${n}`)) n += 1;
    used.add(`${key}#${n}`);
    fresh.push({ ...line, lineKey: `${key}#${n}` });
  }
  return { fresh, skipped: lines.length - fresh.length };
}

export function splitByStartDate<L extends { date: string }>(
  lines: readonly L[],
  startDate: string | null
): { kept: L[]; ignored: number } {
  const kept = startDate ? lines.filter((l) => l.date >= startDate) : [...lines];
  return { kept, ignored: lines.length - kept.length };
}

/** Saldo do sistema na data informada pela fonte × saldo da fonte. */
export function balanceDifference(
  account: FinancialAccount,
  transactions: readonly Transaction[],
  source: { amount: number; date: string }
): { system: number; source: number; difference: number } {
  const untilDate = transactions.filter(
    (t) => t.status === 'paid' && (t.payment_date ?? t.due_date) <= source.date
  );
  const summary = computeAccountBalances([account], untilDate, [], { scope: 'all_independent' });
  const system = Math.round((summary[0]?.current_balance ?? account.opening_balance) * 100) / 100;
  return { system, source: source.amount, difference: Math.round((source.amount - system) * 100) / 100 };
}
