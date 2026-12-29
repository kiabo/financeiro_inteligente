import React, { useEffect, useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog';
import { Input, Label } from '../../../components/ui/input';
import { formatCurrencyBRL, formatDateBR } from '../../../lib/utils';
import { updateTransaction } from '../repository';
import { inheritFrom, reversalCandidates, reversalCategories, validateReversal } from '../reversal';
import type { AuthSessionState, Category, Transaction } from '../types';

interface EditTransactionModalProps {
  session: AuthSessionState;
  transaction: Transaction | null;
  categories: Category[];
  /** Todos os lançamentos, para apontar a despesa que um estorno devolve */
  transactions: Transaction[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export const EditTransactionModal: React.FC<EditTransactionModalProps> = ({
  session,
  transaction,
  categories,
  transactions,
  onClose,
  onSaved,
}) => {
  const [categoryId, setCategoryId] = useState('');
  const [competenceDate, setCompetenceDate] = useState('');
  const [description, setDescription] = useState('');
  const [reversal, setReversal] = useState(false);
  const [originalId, setOriginalId] = useState('');
  /** Produto e projeto copiados da despesa escolhida; `null` não mexe no que está gravado */
  const [copied, setCopied] = useState<{ product_service_id: string | null; project_id: string | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!transaction) return;
    setCategoryId(transaction.category_id ?? '');
    setCompetenceDate(transaction.competence_date);
    setDescription(transaction.description);
    setReversal(Boolean(transaction.is_reversal));
    setOriginalId(transaction.reversal_of_id ?? '');
    setCopied(null);
    setError(null);
  }, [transaction]);

  if (!transaction) return null;

  const direction =
    transaction.transaction_type === 'income' ? 'inflow' : transaction.transaction_type === 'expense' ? 'outflow' : 'neutral';
  // Estorno: só entrada, e nunca num movimento entre empresa e Pessoal (spec 014)
  const canReverse = transaction.transaction_type === 'income' && !transaction.cross_kind;
  const original = originalId ? transactions.find((t) => t.id === originalId) : undefined;
  const candidates = reversal
    ? reversalCandidates(
        { ...transaction, date: transaction.payment_date ?? transaction.due_date },
        transactions
      )
    : [];
  // A despesa já ligada continua na lista mesmo que hoje não passasse no filtro
  if (original && !candidates.some((t) => t.id === original.id)) candidates.unshift(original);

  // Categorias da empresa: as do mesmo sentido, as de movimentação financeira e a atual; no estorno, as de despesa
  const options = reversal
    ? reversalCategories(
        categories,
        transaction.company_id,
        original?.category_id ?? (transaction.is_reversal ? transaction.category_id : null)
      )
    : categories.filter(
        (c) =>
          c.company_id === transaction.company_id &&
          c.parent_id !== null &&
          (c.is_active || c.id === transaction.category_id) &&
          (c.direction === direction || c.direction === 'neutral' || c.id === transaction.category_id)
      );

  const toggleReversal = (checked: boolean) => {
    setReversal(checked);
    setCategoryId('');
    setOriginalId('');
    setCopied(null);
  };

  const chooseOriginal = (id: string) => {
    setOriginalId(id);
    const expense = transactions.find((t) => t.id === id);
    if (!expense) {
      setCopied(null);
      return;
    }
    const { category_id, ...tags } = inheritFrom(expense, categories);
    setCategoryId(category_id ?? '');
    setCopied(tags);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      let reversalFields = {};
      if (reversal) {
        // A soma só é conferida quando o vínculo muda, como no banco
        const linked = originalId && originalId !== transaction.reversal_of_id ? (original ?? null) : null;
        const refused = validateReversal({ ...transaction, category_id: categoryId || null }, linked, transactions);
        if (refused) throw new Error(refused);
        reversalFields = { is_reversal: true, reversal_of_id: originalId || null, ...copied };
      } else if (transaction.is_reversal) {
        // Deixou de ser estorno: o que veio da despesa sai junto com o vínculo
        const inherited = transaction.reversal_of_id ? { product_service_id: null, project_id: null } : {};
        reversalFields = { is_reversal: false, reversal_of_id: null, ...inherited };
      }
      await updateTransaction(session.userId, session.email, transaction.id, {
        category_id: categoryId || null,
        competence_date: competenceDate,
        description,
        ...reversalFields,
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
          {canReverse && (
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={reversal} onChange={(e) => toggleReversal(e.target.checked)} />
              É estorno de uma despesa
            </label>
          )}
          {reversal && (
            <div className="space-y-1.5">
              <Label htmlFor="edit-original">Despesa original (opcional)</Label>
              <select
                id="edit-original"
                value={originalId}
                onChange={(e) => chooseOriginal(e.target.value)}
                className="min-h-[40px] w-full rounded-[4px] border border-[#CBD5E1] bg-white px-3 text-[13px] dark:border-[#1E2F3F] dark:bg-[#08131D]"
              >
                <option value="">Não apontar a despesa</option>
                {candidates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {formatDateBR(t.payment_date ?? t.due_date)} · {formatCurrencyBRL(t.amount)} · {t.description}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="edit-category">Categoria</Label>
            <select
              id="edit-category"
              value={categoryId}
              disabled={Boolean(transaction.cross_kind)}
              onChange={(e) => setCategoryId(e.target.value)}
              className="min-h-[40px] w-full rounded-[4px] border border-[#CBD5E1] bg-white px-3 text-[13px] dark:border-[#1E2F3F] dark:bg-[#08131D]"
            >
              <option value="">{reversal ? 'Escolha a categoria da despesa' : 'Sem categoria'}</option>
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
