import React, { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { Input, Label } from '../../components/ui/input';
import { formatCPF, isValidCPF, normalizeCPF } from '../../lib/utils';
import { editableGroupCodes } from '../core/categoryRules';
import { createCategory, createPersonalProfile, updateCategory } from '../core/repository';
import type { AuthSessionState, Category, Company, FinancialAccount, Transaction } from '../core/types';
import { CategoryGroups } from './CategoryGroups';
import { HierarchySettingsView } from './HierarchySettingsView';

interface PersonalSettingsViewProps {
  session: AuthSessionState;
  /** Recorte da visão Pessoal: no máximo um perfil. */
  companies: Company[];
  accounts: FinancialAccount[];
  categories: Category[];
  transactions: Transaction[];
  onRefresh: () => Promise<void>;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Não foi possível salvar.');

/** Spec 012: perfil Pessoal, suas contas e categorias. */
export const PersonalSettingsView: React.FC<PersonalSettingsViewProps> = ({
  session,
  companies,
  accounts,
  categories,
  transactions,
  onRefresh,
}) => {
  const profile = companies[0];
  const [name, setName] = useState('');
  const [cpf, setCpf] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
      await onRefresh();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const alert = error && (
    <div role="alert" className="rounded-[4px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[13px] font-medium text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#3B1219] dark:text-[#FCA5A5]">
      {error}
    </div>
  );

  const header = (
    <div className="space-y-1">
      <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#72787D]">Pessoal</span>
      <h1 className="font-display text-[24px] font-semibold leading-8 tracking-[-0.02em] text-[#0F172A] dark:text-[#EAF1FF]">
        Minhas Contas
      </h1>
      <p className="text-[14px] leading-5 text-[#42484C] dark:text-[#9DB0C2]">
        Suas finanças ficam separadas das empresas e não entram na DRE, nos totais, nos avisos nem no acesso externo de IA.
      </p>
    </div>
  );

  if (!profile) {
    return (
      <div className="space-y-6">
        {header}
        {alert}
        <Card>
          <CardHeader>
            <CardTitle>Criar o meu perfil Pessoal</CardTitle>
            <CardDescription>Só você vê este perfil. O CPF nunca é enviado à IA.</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid grid-cols-1 gap-4 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!isValidCPF(cpf)) return setError('CPF inválido. Confira os 11 dígitos.');
                void run(() => createPersonalProfile(session.userId, session.email, { name, cpf }));
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="personal-name">Seu nome *</Label>
                <Input id="personal-name" required value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="personal-cpf">CPF *</Label>
                <Input
                  id="personal-cpf"
                  required
                  inputMode="numeric"
                  value={cpf}
                  onChange={(e) => setCpf(formatCPF(normalizeCPF(e.target.value)))}
                  placeholder="000.000.000-00"
                  className="tabular-nums"
                />
              </div>
              <div className="flex items-end">
                <Button type="submit" variant="primary" className="w-full" disabled={busy}>
                  Criar perfil
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  const own = categories.filter((c) => c.company_id === profile.id);
  const groups = own.filter((c) => c.parent_id === null && editableGroupCodes('personal').includes(c.code));

  return (
    <div className="space-y-6">
      {header}
      <HierarchySettingsView
        personal
        session={session}
        groups={[]}
        companies={companies}
        accounts={accounts}
        transactions={transactions}
        onRefresh={onRefresh}
      />
      {alert}
      <Card>
        <CardHeader>
          <CardTitle>Categorias</CardTitle>
          <CardDescription>Renomeie, desative ou crie categorias de rendas e despesas.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <CategoryGroups
            groups={groups}
            categories={own}
            busy={busy}
            permissions={() => ({ rename: true, toggle: true })}
            canCreate={() => true}
            onCreate={(group, newName) => run(() => createCategory(session.userId, session.email, { parentId: group.id, name: newName }))}
            onRename={(category, newName) => run(() => updateCategory(session.userId, session.email, category.id, { name: newName }))}
            onToggle={(category) => run(() => updateCategory(session.userId, session.email, category.id, { is_active: !category.is_active }))}
          />
        </CardContent>
      </Card>
    </div>
  );
};
