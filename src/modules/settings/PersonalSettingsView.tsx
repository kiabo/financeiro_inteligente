import { Plus } from 'lucide-react';
import React, { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { Input, Label } from '../../components/ui/input';
import { formatCPF, isValidCPF, normalizeCPF } from '../../lib/utils';
import { createCategory, createPersonalProfile, updateCategory } from '../core/repository';
import type { AuthSessionState, Category, Company, FinancialAccount, Transaction } from '../core/types';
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

const EDITABLE_GROUPS = ['1.0', '2.0', '4.0', '5.0'];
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
  const [newNames, setNewNames] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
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
  const groups = own.filter((c) => c.parent_id === null && EDITABLE_GROUPS.includes(c.code));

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
          {groups.map((group) => (
            <div key={group.id} className="space-y-2">
              <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[#72787D]">{group.name}</h3>
              <ul className="divide-y divide-[#F1F5F9] dark:divide-[#1E2F3F]">
                {own
                  .filter((c) => c.parent_id === group.id)
                  .map((category) => (
                    <li key={category.id} className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
                      {renaming?.id === category.id ? (
                        <form
                          className="flex flex-1 gap-2"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const ok = await run(() => updateCategory(session.userId, session.email, category.id, { name: renaming.name }));
                            if (ok) setRenaming(null);
                          }}
                        >
                          <Input aria-label={`Novo nome de ${category.name}`} autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: category.id, name: e.target.value })} />
                          <Button type="submit" size="sm" variant="primary" disabled={busy}>Salvar</Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancelar</Button>
                        </form>
                      ) : (
                        <>
                          <span className={category.is_active ? '' : 'text-[#72787D] line-through'}>{category.name}</span>
                          <span className="flex shrink-0 gap-1">
                            <Button size="sm" variant="ghost" onClick={() => setRenaming({ id: category.id, name: category.name })}>
                              Renomear
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void run(() => updateCategory(session.userId, session.email, category.id, { is_active: !category.is_active }))}
                            >
                              {category.is_active ? 'Desativar' : 'Reativar'}
                            </Button>
                          </span>
                        </>
                      )}
                    </li>
                  ))}
              </ul>
              <form
                className="flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await run(() => createCategory(session.userId, session.email, { parentId: group.id, name: newNames[group.id] ?? '' }));
                  if (ok) setNewNames((prev) => ({ ...prev, [group.id]: '' }));
                }}
              >
                <Input
                  aria-label={`Nova categoria em ${group.name}`}
                  placeholder="Nova categoria"
                  value={newNames[group.id] ?? ''}
                  onChange={(e) => setNewNames((prev) => ({ ...prev, [group.id]: e.target.value }))}
                />
                <Button type="submit" size="sm" variant="outline" disabled={busy || !(newNames[group.id] ?? '').trim()}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>Adicionar</span>
                </Button>
              </form>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
};
