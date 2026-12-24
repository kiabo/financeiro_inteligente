import React, { useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog';
import { Input, Label } from '../../../components/ui/input';
import { getTodayISO, parseMoneyInput } from '../../../lib/utils';
import { buildCrossMovement, CROSS_KIND_LABELS, CROSS_NATURES, type CrossNature } from '../crossMovements';
import { createCrossMovement } from '../repository';
import type { AuthSessionState, Category, Company, CrossKind, FinancialAccount } from '../types';
import { isPersonal } from '../workspaceSpace';

interface CrossMovementModalProps {
  session: AuthSessionState;
  companies: Company[];
  accounts: FinancialAccount[];
  categories: Category[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const SELECT_CLASS =
  'min-h-[40px] w-full rounded-[4px] border border-[#CBD5E1] bg-white px-3 text-[13px] dark:border-[#1E2F3F] dark:bg-[#08131D]';

/** Spec 012: declara uma vez o dinheiro que passou entre empresa e Pessoal. */
export const CrossMovementModal: React.FC<CrossMovementModalProps> = ({
  session,
  companies,
  accounts,
  categories,
  onClose,
  onSaved,
}) => {
  const sideOf = (account: FinancialAccount) => companies.find((c) => c.id === account.company_id);
  const personalAccounts = accounts.filter((a) => a.is_active && sideOf(a) && isPersonal(sideOf(a)!));
  const companyAccounts = accounts.filter((a) => a.is_active && sideOf(a) && !isPersonal(sideOf(a)!));

  const [kind, setKind] = useState<CrossKind>('prolabore');
  const [nature, setNature] = useState<CrossNature | ''>('');
  const [companyAccountId, setCompanyAccountId] = useState(companyAccounts[0]?.id ?? '');
  const [personalAccountId, setPersonalAccountId] = useState(personalAccounts[0]?.id ?? '');
  const [categoryId, setCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(getTodayISO());
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const companyAccount = companyAccounts.find((a) => a.id === companyAccountId);
  const personalAccount = personalAccounts.find((a) => a.id === personalAccountId);
  const natures = CROSS_NATURES[kind];
  // A despesa é do lado de quem devia: Pessoal quando a empresa pagou, empresa quando o titular pagou
  const debtor = kind === 'company_paid_personal' ? personalAccount : kind === 'owner_paid_company' ? companyAccount : undefined;
  const expenseCategories = categories.filter(
    (c) => c.company_id === debtor?.company_id && c.parent_id !== null && c.is_active && c.direction === 'outflow'
  );
  const accountLabel = (a: FinancialAccount) => {
    const owner = sideOf(a)!;
    return isPersonal(owner) ? a.name : `${a.name} · ${owner.trade_name ?? owner.legal_name}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (!companyAccount || !personalAccount) throw new Error('Escolha as duas contas.');
      const value = parseMoneyInput(amount);
      if (value === null) throw new Error('Valor inválido. Use números, ex.: 1.500,00.');
      await createCrossMovement(
        session.userId,
        session.email,
        buildCrossMovement({
          kind,
          amount: value,
          date,
          description,
          companyAccount,
          personalAccount,
          companies,
          categories,
          nature: nature || undefined,
          categoryId: categoryId || undefined,
        })
      );
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  };

  const select = (id: string, label: string, value: string, onChange: (v: string) => void, options: Array<[string, string]>) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} className={SELECT_CLASS} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Movimento empresa ↔ Pessoal</DialogTitle>
          <DialogDescription>Declare uma vez: os lançamentos dos dois lados são criados juntos, já pagos.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {error && (
            <p role="alert" className="text-[12px] font-medium text-[#991B1B] dark:text-[#FCA5A5]">
              {error}
            </p>
          )}
          {select('cross-kind', 'O que aconteceu', kind, (v) => {
            setKind(v as CrossKind);
            setNature('');
            setCategoryId('');
          }, Object.entries(CROSS_KIND_LABELS))}
          {natures &&
            select('cross-nature', 'Tratar como', nature, (v) => setNature(v as CrossNature | ''), [
              ['', 'Escolha'],
              ...natures.map((n): [string, string] => [n, n === 'prolabore' ? 'Pró-labore' : n === 'profit_distribution' ? 'Distribuição de lucros' : n === 'contribution' ? 'Aporte' : 'Empréstimo']),
            ])}
          {select('cross-company', 'Conta da empresa', companyAccountId, (v) => {
            setCompanyAccountId(v);
            setCategoryId('');
          }, companyAccounts.map((a) => [a.id, accountLabel(a)]))}
          {select('cross-personal', 'Conta pessoal', personalAccountId, setPersonalAccountId, personalAccounts.map((a) => [a.id, accountLabel(a)]))}
          {debtor &&
            select('cross-category', 'Categoria da despesa paga', categoryId, setCategoryId, [
              ['', 'Escolha'],
              ...expenseCategories.map((c): [string, string] => [c.id, `${c.code} · ${c.name}`]),
            ])}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cross-amount">Valor (R$)</Label>
              <Input id="cross-amount" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cross-date">Data</Label>
              <Input id="cross-date" required type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cross-description">Descrição (opcional)</Label>
            <Input id="cross-description" maxLength={240} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Salvando…' : 'Declarar'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
