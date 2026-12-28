import { suggestOperationType, type OperationType } from '../../../src/modules/integrations/operationTypes.ts';
import { maskDocuments } from '../history/maskDocuments.ts';
import { ProviderRequestError } from '../history/providerClients.ts';

/**
 * Movimentação do extrato do Sicoob → linha de extrato (spec 010).
 * `descInfComplementar` dos Pix vem como `tipo|@nome|@documento|@mensagem`. O documento é **descartado**;
 * o que sobra passa pelo mascaramento (nome de MEI carrega documento).
 */

export interface SicoobLine {
  id: string;
  /** AAAA-MM-DD */
  date: string;
  /** Positivo = entrada */
  amount: number;
  description: string;
  counterparty: string | null;
  operationType: OperationType;
  /** Descrição do banco, guardada como veio */
  sourceType: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const clean = (value: string): string => maskDocuments(value).trim();
/** Trecho que é só documento (inteiro ou já escondido pelo banco) */
const isDocument = (value: string): boolean => /^[\d*./ -]*$/.test(value);
const unexpected = () => new ProviderRequestError('Resposta inesperada do Sicoob: há movimentação sem número, data ou valor.', true);

function dateOf(entry: Record<string, unknown>): string {
  const found = [entry.data, entry.dataLote].map((v) => /^\d{4}-\d{2}-\d{2}/.exec(text(v))?.[0]).find(Boolean);
  if (!found) throw unexpected();
  return found;
}

/** `null` = fora do extrato (lançamento futuro). */
export function mapSicoobEntry(entry: Record<string, unknown>, todayISO: string): SicoobLine | null {
  const id = text(entry.transactionId);
  const value = Number(text(entry.valor) || (typeof entry.valor === 'number' ? entry.valor : Number.NaN));
  if (!id || id.length > 150 || !Number.isFinite(value)) throw unexpected();
  const date = dateOf(entry);
  if (date > todayISO) return null;

  const kind = text(entry.tipo).toUpperCase();
  const absolute = Math.round(Math.abs(value) * 100) / 100;
  const amount = kind === 'DEBITO' ? -absolute : kind === 'CREDITO' ? absolute : Math.round(value * 100) / 100;

  const operation = clean(text(entry.descricao));
  const parts = text(entry.descInfComplementar).split(/\|@?/).map((p) => p.trim());
  const structured = parts.length > 1;
  // No formato com separadores, o primeiro trecho repete o tipo do Pix
  const extras = (structured ? parts.slice(1) : parts).filter((p) => p && !isDocument(p)).map(clean);
  const name = structured && parts[1] && !isDocument(parts[1]) ? clean(parts[1]).slice(0, 160) : null;
  const description = [operation, ...extras].filter(Boolean).join(' · ').slice(0, 240);

  return {
    id,
    date,
    amount,
    description: description.length >= 2 ? description : 'Lançamento do extrato',
    counterparty: name,
    operationType: suggestOperationType(operation, amount),
    sourceType: text(entry.descricao).slice(0, 80),
  };
}
