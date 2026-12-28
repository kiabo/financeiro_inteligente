/** Regras de tela da conexão do Sicoob (spec 010). Funções puras. */

/** Dias antes do vencimento em que a tela começa a avisar */
export const CERTIFICATE_WARNING_DAYS = 30;

export interface CertificateStatus {
  tone: 'ok' | 'warning' | 'error';
  text: string;
}

const formatBR = (iso: string) => iso.split('-').reverse().join('/');

export function certificateStatus(validUntil: string | undefined, todayISO: string): CertificateStatus | null {
  if (!validUntil) return null;
  const days = Math.round((Date.parse(`${validUntil}T00:00:00Z`) - Date.parse(`${todayISO}T00:00:00Z`)) / 86_400_000);
  if (!Number.isFinite(days)) return null;
  if (days < 0) return { tone: 'error', text: `Certificado vencido em ${formatBR(validUntil)}. Envie o novo em "Trocar certificado".` };
  if (days <= CERTIFICATE_WARNING_DAYS) {
    const left = days === 0 ? 'vence hoje' : days === 1 ? 'vence amanhã' : `vence em ${days} dias`;
    return { tone: 'warning', text: `Certificado ${left} (${formatBR(validUntil)}).` };
  }
  return { tone: 'ok', text: `Certificado válido até ${formatBR(validUntil)}.` };
}

export interface MonthSummary {
  /** AAAA-MM */
  month: string;
  lines: number;
  incoming: number;
  outgoing: number;
}

/** Quantidade, entradas e saídas por mês, para conferir com o aplicativo do banco. */
export function summarizeByMonth(lines: ReadonlyArray<{ line_date: string; amount: number }>): MonthSummary[] {
  const months = new Map<string, { lines: number; incoming: number; outgoing: number }>();
  for (const line of lines) {
    const key = line.line_date.slice(0, 7);
    const month = months.get(key) ?? { lines: 0, incoming: 0, outgoing: 0 };
    const cents = Math.round(Number(line.amount) * 100);
    month.lines += 1;
    if (cents > 0) month.incoming += cents;
    else month.outgoing -= cents;
    months.set(key, month);
  }
  return [...months.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, m]) => ({ month, lines: m.lines, incoming: m.incoming / 100, outgoing: m.outgoing / 100 }));
}
