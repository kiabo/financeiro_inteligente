import { Undo2 } from 'lucide-react';
import React, { useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { formatCurrencyBRL } from '../../../lib/utils';
import { summarizeByMonth } from '../sicoob';
import type { BankStatementImport, ReconciliationItem } from '../types';
import { formatDateBR } from './moduleUi';
import { UndoImportDialog } from './UndoImportDialog';

const FORMAT_LABEL: Record<BankStatementImport['file_format'], string> = { api: 'Banco', ofx: 'OFX', csv: 'CSV', pdf: 'PDF' };

/** Importações da conta, com os totais para conferir com o banco e o "Desfazer" (spec 010). */
export const ImportsCard: React.FC<{
  imports: BankStatementImport[];
  lines: ReconciliationItem[];
  onUndone: (result: { deleted: number; kept: number }) => void | Promise<void>;
}> = ({ imports, lines, onUndone }) => {
  const [target, setTarget] = useState<BankStatementImport | null>(null);
  if (imports.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Importações</CardTitle>
        <CardDescription>O que cada uma trouxe para esta conta. Dá para desfazer a que veio errada.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        {imports.map((i) => {
          const months = summarizeByMonth(lines.filter((l) => l.import_id === i.id));
          return (
            <div key={i.id} className="flex flex-wrap items-start justify-between gap-2 text-[13px]">
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {i.file_name} <span className="font-normal text-[#72787D]">· {FORMAT_LABEL[i.file_format]} · em {formatDateBR(i.created_at.slice(0, 10))}</span>
                </p>
                {months.length === 0 ? (
                  <p className="text-[12px] text-[#72787D]">Nenhuma linha nova.</p>
                ) : (
                  months.map((m) => (
                    <p key={m.month} className="text-[12px] tabular-nums text-[#72787D]">
                      {m.month.split('-').reverse().join('/')}: {m.lines} linha(s) · entradas {formatCurrencyBRL(m.incoming)} · saídas{' '}
                      {formatCurrencyBRL(m.outgoing)}
                    </p>
                  ))
                )}
              </div>
              <Button size="sm" variant="outline" onClick={() => setTarget(i)}>
                <Undo2 className="h-3.5 w-3.5" />
                Desfazer
              </Button>
            </div>
          );
        })}
      </CardContent>
      <UndoImportDialog
        target={target}
        onClose={() => setTarget(null)}
        onDone={async (result) => {
          setTarget(null);
          await onUndone(result);
        }}
      />
    </Card>
  );
};
