import { Loader2, Trash2 } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog';
import { formatCurrencyBRL } from '../../../lib/utils';
import { planImportUndo, type UndoPlan, type UndoTransaction } from '../importUndo';
import { fetchImportUndoData, undoStatementImport } from '../integrationsApi';
import type { BankStatementImport } from '../types';
import { formatDateBR, Notice, Toggle } from './moduleUi';

const TransactionList: React.FC<{ title: string; items: UndoTransaction[] }> = ({ title, items }) =>
  items.length === 0 ? null : (
    <div className="space-y-1">
      <p className="text-[12px] font-semibold">
        {title} ({items.length})
      </p>
      <ul className="max-h-32 space-y-0.5 overflow-y-auto text-[12px] text-[#42484C] dark:text-[#9DB0C2]">
        {items.map((t) => (
          <li key={t.id} className="flex justify-between gap-3">
            <span className="min-w-0 truncate">
              {t.date ? `${formatDateBR(t.date)} · ` : ''}
              {t.description}
            </span>
            <span className="shrink-0 tabular-nums">{formatCurrencyBRL(t.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );

/** Mostra o que sai e o que fica; só apaga depois da confirmação (spec 010, CA7). */
export const UndoImportDialog: React.FC<{
  target: BankStatementImport | null;
  onClose: () => void;
  onDone: (result: { deleted: number; kept: number }) => void | Promise<void>;
}> = ({ target, onClose, onDone }) => {
  const [data, setData] = useState<{ lines: number; plan: UndoPlan } | null>(null);
  const [deleteCreated, setDeleteCreated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const id = target?.id ?? null;

  useEffect(() => {
    setData(null);
    setDeleteCreated(false);
    setError(null);
    setWorking(false);
    if (!id) return;
    let cancelled = false;
    fetchImportUndoData(id)
      .then((loaded) => !cancelled && setData({ lines: loaded.itemIds.size, plan: planImportUndo(loaded) }))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : 'Não foi possível carregar a importação.'));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const confirm = async () => {
    if (!id) return;
    setWorking(true);
    setError(null);
    try {
      await onDone(await undoStatementImport(id, deleteCreated));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível desfazer.');
    } finally {
      setWorking(false);
    }
  };

  const plan = data?.plan;
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && !working && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Desfazer importação</DialogTitle>
          <DialogDescription>{target?.file_name}</DialogDescription>
        </DialogHeader>
        <div className="mt-4 space-y-3">
          {error && <Notice tone="error">{error}</Notice>}
          {!data && !error && <p className="text-[13px] text-[#72787D]">Conferindo o que esta importação fez…</p>}
          {data && plan && (
            <>
              <p className="text-[13px]">
                Saem <strong>{data.lines}</strong> linha(s) do extrato. Isso não pode ser desfeito; para tê-las de volta é preciso importar de novo.
              </p>
              {plan.deletable.length > 0 && (
                <Toggle
                  id="undo-delete-created"
                  checked={deleteCreated}
                  onChange={setDeleteCreated}
                  label={`Apagar também os lançamentos que ela criou (${plan.deletable.length})`}
                  description="Desligado, eles continuam no sistema, sem linha de extrato."
                />
              )}
              <TransactionList title={deleteCreated ? 'Serão apagados' : 'Criados por ela (ficam)'} items={plan.deletable} />
              {deleteCreated && <TransactionList title="Saem junto, por serem o outro lado (empresa ↔ Pessoal)" items={plan.pairs} />}
              <TransactionList title="Ficam: também usados em outra importação" items={plan.keptShared} />
              <TransactionList title="Ficam: já existiam e foram só ligados (se foram marcados como pagos, continuam pagos)" items={plan.keptExisting} />
            </>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" disabled={working} onClick={onClose}>
              Cancelar
            </Button>
            <Button type="button" variant="destructive" disabled={!data || working} onClick={() => void confirm()}>
              {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Desfazer importação
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
