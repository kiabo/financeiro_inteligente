import React from 'react';
import { Input, Label } from '../../../components/ui/input';

/** Dados do banco na conexão do Sicoob (spec 010). Nada daqui é guardado no navegador. */

export interface SicoobFormValue {
  clientId: string;
  accountNumber: string;
  file: File | null;
  password: string;
}

export const EMPTY_SICOOB_FORM: SicoobFormValue = { clientId: '', accountNumber: '', file: null, password: '' };

/** Um certificado A1 tem poucos KB; o servidor recusa acima deste tamanho. */
const MAX_BYTES = 100 * 1024;

export async function readCertificateFile(file: File): Promise<string> {
  if (file.size > MAX_BYTES) throw new Error('O arquivo é grande demais para um certificado A1 (.pfx ou .p12).');
  const bytes = new Uint8Array(await file.arrayBuffer());
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
}

export const SicoobFields: React.FC<{
  idPrefix: string;
  value: SicoobFormValue;
  onChange: (value: SicoobFormValue) => void;
  serverIp: string | null;
  required?: boolean;
}> = ({ idPrefix, value, onChange, serverIp, required }) => {
  const mark = required ? ' *' : '';
  const set = (patch: Partial<SicoobFormValue>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-4">
      <p className="text-[12px] leading-4 text-[#42484C] dark:text-[#9DB0C2]">
        No portal de desenvolvedores do Sicoob, o aplicativo precisa ter a API <strong>Conta Corrente</strong> com permissão de consulta.
        {serverIp ? (
          <>
            {' '}
            Cadastre lá o endereço deste servidor: <span className="font-mono">{serverIp}</span>.
          </>
        ) : null}{' '}
        O sistema só lê o extrato e o saldo; não há como movimentar dinheiro por aqui.
      </p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-client`}>Client id do aplicativo{mark}</Label>
          <Input id={`${idPrefix}-client`} autoComplete="off" required={required} value={value.clientId} onChange={(e) => set({ clientId: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-account`}>Número da conta, com o dígito{mark}</Label>
          <Input
            id={`${idPrefix}-account`}
            inputMode="numeric"
            autoComplete="off"
            required={required}
            value={value.accountNumber}
            onChange={(e) => set({ accountNumber: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-file`}>Certificado A1 (.pfx ou .p12){mark}</Label>
          <Input id={`${idPrefix}-file`} type="file" accept=".pfx,.p12" required={required} onChange={(e) => set({ file: e.target.files?.[0] ?? null })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-password`}>Senha do certificado{mark}</Label>
          <Input
            id={`${idPrefix}-password`}
            type="password"
            autoComplete="new-password"
            required={required}
            value={value.password}
            onChange={(e) => set({ password: e.target.value })}
          />
        </div>
      </div>
      <p className="text-[11px] text-[#72787D]">
        O certificado é a identidade digital da empresa. Ele fica cifrado no servidor e nunca volta para a tela; a senha e o arquivo original não são guardados.
      </p>
    </div>
  );
};
