/** Spec 010 (CA7): o que o desfazer apaga e o que mantém; resumo por mês e aviso do certificado. */
import { assertEqual, runCases } from '../../../../scripts/testHarness.ts';
import { planImportUndo, type UndoLink, type UndoTransaction } from '../importUndo.ts';
import { certificateStatus, summarizeByMonth } from '../sicoob.ts';

export function runImportUndoTests() {
  const t = (id: string, cross: string | null = null): UndoTransaction => ({ id, cross_movement_id: cross, description: id, amount: 10, date: '2026-12-10' });
  const link = (item_id: string, transaction_id: string, origin: UndoLink['origin'] = 'created'): UndoLink => ({ item_id, transaction_id, origin });
  const ids = (list: UndoTransaction[]) => list.map((x) => x.id).sort().join();

  return runCases([
    ['desfazer: apaga só o criado por esta importação (010 CA7)', () => {
      const plan = planImportUndo({
        itemIds: new Set(['l1', 'l2', 'l3', 'l4']),
        recordedIds: new Set(),
        links: [
          link('l1', 'criado'),
          link('l2', 'existente', 'linked'),
          link('l3', 'dividido'),
          link('outra-1', 'dividido', 'linked'),
          link('l4', 'lado-a'),
          link('outra-2', 'lado-b', 'linked'),
        ],
        transactions: [t('criado'), t('existente'), t('dividido'), t('lado-a', 'g1'), t('lado-b', 'g1')],
      });
      assertEqual(ids(plan.deletable), 'criado', 'sai');
      assertEqual(ids(plan.keptShared), 'dividido,lado-a', 'ficam os usados em outra importação');
      assertEqual(ids(plan.keptExisting), 'existente', 'o que já existia fica');
      assertEqual(ids(plan.pairs), '', 'sem pares saindo');
    }],
    ['desfazer: o par entre empresa e Pessoal sai junto e é avisado (010 CA7)', () => {
      const plan = planImportUndo({
        itemIds: new Set(['l1']),
        recordedIds: new Set(),
        links: [link('l1', 'empresa')],
        transactions: [t('empresa', 'g1'), t('pessoal', 'g1'), t('solto')],
      });
      assertEqual(ids(plan.deletable), 'empresa', 'sai');
      assertEqual(ids(plan.pairs), 'pessoal', 'par');
    }],
    ['desfazer: o anotado pela importação é criado, com ou sem linha (015 CA4, CA5)', () => {
      const plan = planImportUndo({
        itemIds: new Set(['l1', 'l2']),
        recordedIds: new Set(['venda', 'a-receber', 'venda-usada', 'apagada']),
        links: [link('l1', 'venda', 'linked'), link('l2', 'existente', 'linked'), link('outra-1', 'venda-usada', 'linked')],
        transactions: [t('venda'), t('a-receber'), t('venda-usada'), t('existente')],
      });
      assertEqual(ids(plan.deletable), 'a-receber,venda', 'saem');
      assertEqual(ids(plan.keptShared), 'venda-usada', 'usada em outra importação fica');
      assertEqual(ids(plan.keptExisting), 'existente', 'o que já existia fica');
    }],
    ['resumo por mês: quantidade, entradas e saídas em centavos exatos (010 CA2)', () => {
      const months = summarizeByMonth([
        { line_date: '2026-12-01', amount: -0.1 },
        { line_date: '2026-12-02', amount: -0.2 },
        { line_date: '2026-11-30', amount: 100 },
      ]);
      assertEqual(JSON.stringify(months), JSON.stringify([
        { month: '2026-11', lines: 1, incoming: 100, outgoing: 0 },
        { month: '2026-12', lines: 2, incoming: 0, outgoing: 0.3 },
      ]), 'meses');
    }],
    ['certificado: avisa a 30 dias e depois de vencido (010)', () => {
      const tone = (date: string) => certificateStatus(date, '2026-12-27')?.tone;
      assertEqual(tone('2027-05-21'), 'ok', 'longe');
      assertEqual(tone('2027-01-26'), 'warning', '30 dias');
      assertEqual(tone('2027-01-27'), 'ok', '31 dias');
      assertEqual(tone('2026-12-27'), 'warning', 'hoje');
      assertEqual(tone('2026-12-26'), 'error', 'vencido');
      assertEqual(certificateStatus(undefined, '2026-12-27'), null, 'sem data');
    }],
  ]);
}
