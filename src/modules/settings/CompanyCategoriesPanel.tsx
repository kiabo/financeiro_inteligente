import React, { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { Label } from '../../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select';
import { categoryPermissions, editableGroupCodes } from '../core/categoryRules';
import { createCategory, updateCategory } from '../core/repository';
import type { AuthSessionState, Category, Company } from '../core/types';
import { CategoryGroups } from './CategoryGroups';

interface CompanyCategoriesPanelProps {
  session: AuthSessionState;
  companies: Company[];
  categories: Category[];
  onRefresh: () => Promise<void>;
}

/** Spec 013: plano de contas de uma empresa por vez. */
export const CompanyCategoriesPanel: React.FC<CompanyCategoriesPanelProps> = ({ session, companies, categories, onRefresh }) => {
  const [companyId, setCompanyId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const company = companies.find((c) => c.id === companyId) ?? companies[0];

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
      await onRefresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const own = categories.filter((c) => c.company_id === company?.id);
  const groups = own.filter((c) => c.parent_id === null).sort((a, b) => a.code.localeCompare(b.code));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Plano de contas</CardTitle>
        <CardDescription>
          {company
            ? 'Crie, renomeie ou desative categorias. As categorias padrão não podem ser desativadas, e os grupos 7.0 e 8.0 são usados pelo sistema. O nome pode ser lido pela IA: não use nomes de pessoas ou empresas.'
            : 'Cadastre uma empresa para ver o plano de contas.'}
        </CardDescription>
      </CardHeader>
      {company && (
        <CardContent className="space-y-5">
          {companies.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="categories-company">Empresa</Label>
              <Select value={company.id} onValueChange={(id) => { setError(null); setCompanyId(id); }}>
                <SelectTrigger id="categories-company">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {companies.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.trade_name || c.legal_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <CategoryGroups
            key={company.id}
            showCode
            groups={groups}
            categories={own}
            busy={busy}
            errorMessage={error}
            permissions={(category, group) => categoryPermissions(category, group, 'business')}
            canCreate={(group) => editableGroupCodes('business').includes(group.code)}
            onCreate={(group, name) => run(() => createCategory(session.userId, session.email, { parentId: group.id, name }))}
            onRename={(category, name) => run(() => updateCategory(session.userId, session.email, category.id, { name }))}
            onToggle={(category) => run(() => updateCategory(session.userId, session.email, category.id, { is_active: !category.is_active }))}
          />
        </CardContent>
      )}
    </Card>
  );
};
