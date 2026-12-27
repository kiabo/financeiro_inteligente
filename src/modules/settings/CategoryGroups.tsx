import { Plus } from 'lucide-react';
import React, { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import type { Category } from '../core/types';

interface CategoryGroupsProps {
  /** Linhas de grupo (1.0, 2.0…) a mostrar, na ordem. */
  groups: Category[];
  /** Categorias da mesma empresa ou perfil. */
  categories: Category[];
  permissions: (category: Category, group: Category) => { rename: boolean; toggle: boolean };
  canCreate: (group: Category) => boolean;
  busy: boolean;
  /** Mostrada junto do grupo em que se tentou a última alteração. */
  errorMessage?: string | null;
  showCode?: boolean;
  onCreate: (group: Category, name: string) => Promise<boolean>;
  onRename: (category: Category, name: string) => Promise<boolean>;
  onToggle: (category: Category) => Promise<boolean>;
}

/** Plano de contas por grupo, com criação, renomeação e desativação (specs 012 e 013). */
export const CategoryGroups: React.FC<CategoryGroupsProps> = ({
  groups,
  categories,
  permissions,
  canCreate,
  busy,
  errorMessage,
  showCode = false,
  onCreate,
  onRename,
  onToggle,
}) => {
  const [newNames, setNewNames] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [lastGroupId, setLastGroupId] = useState<string | null>(null);

  return (
    <>
      {groups.map((group) => (
        <div key={group.id} className="space-y-2">
          <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[#72787D]">
            {showCode ? `${group.code} ${group.name}` : group.name}
          </h3>
          <ul className="divide-y divide-[#F1F5F9] dark:divide-[#1E2F3F]">
            {categories
              .filter((c) => c.parent_id === group.id)
              .map((category) => {
                const allowed = permissions(category, group);
                const label = showCode ? `${category.code} ${category.name}` : category.name;
                return (
                  <li key={category.id} className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
                    {renaming?.id === category.id ? (
                      <form
                        className="flex flex-1 gap-2"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setLastGroupId(group.id);
                          if (await onRename(category, renaming.name)) setRenaming(null);
                        }}
                      >
                        <Input aria-label={`Novo nome de ${category.name}`} autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: category.id, name: e.target.value })} />
                        <Button type="submit" size="sm" variant="primary" disabled={busy}>Salvar</Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancelar</Button>
                      </form>
                    ) : (
                      <>
                        <span className={category.is_active ? '' : 'text-[#72787D] line-through'}>{label}</span>
                        <span className="flex shrink-0 gap-1">
                          {allowed.rename && (
                            <Button size="sm" variant="ghost" onClick={() => setRenaming({ id: category.id, name: category.name })}>
                              Renomear
                            </Button>
                          )}
                          {allowed.toggle && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => {
                                setLastGroupId(group.id);
                                void onToggle(category);
                              }}
                            >
                              {category.is_active ? 'Desativar' : 'Reativar'}
                            </Button>
                          )}
                        </span>
                      </>
                    )}
                  </li>
                );
              })}
          </ul>
          {errorMessage && lastGroupId === group.id && (
            <p role="alert" className="text-[13px] font-medium text-[#991B1B] dark:text-[#FCA5A5]">
              {errorMessage}
            </p>
          )}
          {canCreate(group) && (
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                setLastGroupId(group.id);
                if (await onCreate(group, newNames[group.id] ?? '')) setNewNames((prev) => ({ ...prev, [group.id]: '' }));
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
          )}
        </div>
      ))}
    </>
  );
};
