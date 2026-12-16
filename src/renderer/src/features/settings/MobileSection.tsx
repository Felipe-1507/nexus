import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { BRAND } from '@shared/brand';
import { MOBILE_PASSWORD_MIN, type MobileStatus } from '@shared/mobile';
import { Button } from '@renderer/components/ui/Button';
import { CopyButton } from '@renderer/features/chat/CopyButton';
import { invoke } from '@renderer/lib/ipc';

const key = ['mobile'] as const;

function useMobileMutation<T>(mutationFn: (input: T) => Promise<MobileStatus>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: (status) => queryClient.setQueryData(key, status) });
}

/** Configurações → Celular: liga a página, define a senha e mostra o endereço para abrir no telefone. */
export function MobileSection() {
  // O Tailscale pode conectar ou cair, e um celular pode entrar, com esta tela aberta.
  const status = useQuery({ queryKey: key, queryFn: () => invoke('mobile:status'), refetchInterval: 5_000 }).data;
  const setEnabled = useMobileMutation((enabled: boolean) => invoke('mobile:setEnabled', { enabled }));
  const setPassword = useMobileMutation((password: string) => invoke('mobile:setPassword', { password }));
  const disconnect = useMobileMutation(() => invoke('mobile:disconnectAll'));
  const [draft, setDraft] = useState('');
  const failure = [setEnabled, setPassword, disconnect].find((m) => m.isError)?.error;

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    try {
      await setPassword.mutateAsync(draft);
      setDraft('');
    } catch {
      // a mensagem aparece abaixo
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-surface p-5" data-testid="mobile-settings">
      <h2 className="text-sm font-semibold">Celular</h2>
      <p className="mt-1 text-xs leading-5 text-muted">
        Converse com o Claude deste computador pelo telefone, de qualquer lugar. Os dois precisam estar no mesmo
        Tailscale; a página não fica aberta na internet nem na rede local. O computador precisa estar ligado, com o{' '}
        {BRAND.productName} aberto (pode ser em segundo plano).
      </p>
      {status && (
        <div className="mt-4 space-y-4 text-sm">
          <form onSubmit={(e) => void savePassword(e)} className="flex items-end gap-2">
            <label className="min-w-0 flex-1">
              <span className="text-xs text-muted">
                {status.hasPassword ? 'Trocar a senha (desconecta os celulares)' : 'Crie uma senha para entrar'}
              </span>
              <input
                type="password"
                autoComplete="new-password"
                value={draft}
                placeholder={`Pelo menos ${MOBILE_PASSWORD_MIN} caracteres`}
                onChange={(e) => setDraft(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-bg px-2.5 py-1.5 text-sm outline-none focus:border-accent"
                data-testid="mobile-password"
              />
            </label>
            <Button type="submit" disabled={draft.length < MOBILE_PASSWORD_MIN || setPassword.isPending}>
              Salvar senha
            </Button>
          </form>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={status.enabled}
              disabled={!status.hasPassword || setEnabled.isPending}
              onChange={(e) => setEnabled.mutate(e.target.checked)}
              className="mt-1 accent-accent"
              data-testid="mobile-enabled"
            />
            <span>
              Permitir acesso pelo celular
              <span className="block text-xs text-muted">
                Quem entrar pode mandar o Claude trabalhar neste computador, no modo de permissão de cada Workspace.
                Enquanto estiver ligado, o computador não suspende sozinho.
              </span>
            </span>
          </label>
          {status.urls.map((url) => (
            <div key={url} className="flex items-center gap-2 rounded-lg bg-bg px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs select-text" data-testid="mobile-url">
                {url}
              </span>
              <CopyButton text={url} label="Copiar endereço" />
            </div>
          ))}
          {status.urls.length > 0 && (
            <p className="text-xs leading-5 text-muted">
              No iPhone, abra o endereço no Safari, toque em Compartilhar e em “Adicionar à Tela de Início”.
            </p>
          )}
          {status.problem && (
            <p role="alert" className="text-xs text-danger">
              {status.problem}
            </p>
          )}
          {status.devices > 0 && (
            <div className="flex items-center gap-3 text-xs text-muted">
              <span>
                {status.devices === 1 ? '1 aparelho com login ativo' : `${status.devices} aparelhos com login ativo`}
              </span>
              <Button className="px-2.5 py-1 text-xs" onClick={() => disconnect.mutate(undefined)}>
                Desconectar todos
              </Button>
            </div>
          )}
        </div>
      )}
      {failure && (
        <p role="alert" className="mt-3 text-xs text-danger">
          {failure.message}
        </p>
      )}
    </section>
  );
}
