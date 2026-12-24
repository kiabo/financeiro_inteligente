import React, { useEffect, useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog';
import { Input, Label } from '../../../components/ui/input';
import { formatCurrencyBRL } from '../../../lib/utils';
import { updateTransaction } from '../repository';
import type { AuthSessionState, Category, Transaction } from '../types';

interface EditTransactionModalProps {
  session: AuthSessionState;
  transaction: Transaction | null;
  categories: Category[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export const EditTransactionModal: React.FC<EditTransactionModalProps> = ({
  session,
  transaction,
  categories,
  onClose,
  onSaved,
}) => {
  const [categoryId, setCategoryId] = useState('');
  const [competenceDate, setCompetenceDate] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!transaction) return;
    setCategoryId(transaction.category_id ?? '');
    setCompetenceDate(transaction.competence_date);
    setDescription(transaction.description);
    setError(null);
  }, [transaction]);

  if (!transaction) return null;

  const direction =
    transaction.transaction_type === 'income' ? 'inflow' : transaction.transaction_type === 'expense' ? 'outflow' : 'neutral';
  // Categorias da empresa: as do mesmo sentido, as de movimentação financeira e a atual
  const options = categories.filter(
    (c) =>
      c.company_id === transaction.company_id &&
      c.parent_id !== null &&
      (c.is_active || c.id === transaction.category_id) &&
      (c.direction === direction || c.direction === 'neutral' || c.id === transaction.category_id)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateTransaction(session.userId, session.email, transaction.id, {
        category_id: categoryId || null,
        competence_date: competenceDate,
        description,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Editar lançamento</DialogTitle>
          <DialogDescription>
            {formatCurrencyBRL(transaction.amount)} · o valor, a conta e o pagamento não mudam aqui.
            {transaction.cross_kind &&
              ' Faz parte de um movimento entre empresa e Pessoal: a data vale para os dois lados; para trocar a categoria, exclua e declare de novo.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <p role="alert" className="text-[12px] font-medium text-[#991B1B] dark:text-[#FCA5A5]">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="edit-description">Descrição</Label>
            <Input id="edit-description" value={description} maxLength={240} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-category">Categoria</Label>
            <select
              id="edit-category"
              value={categoryId}
              disabled={Boolean(transaction.cross_kind)}
              onChange={(e) => setCategoryId(e.target.value)}
              className="min-h-[40px] w-full rounded-[4px] border border-[#CBD5E1] bg-white px-3 text-[13px] dark:border-[#1E2F3F] dark:bg-[#08131D]"
            >
              <option value="">Sem categoria</option>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-competence">Data de competência</Label>
            <Input id="edit-competence" type="date" value={competenceDate} onChange={(e) => setCompetenceDate(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Salvando…' : 'Salvar'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
