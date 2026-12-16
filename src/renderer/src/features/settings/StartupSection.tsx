import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BRAND } from '@shared/brand';
import { invoke } from '@renderer/lib/ipc';

const key = ['startup'] as const;

/** Configurações → Iniciar com o Windows. */
export function StartupSection() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: key, queryFn: () => invoke('startup:get') }).data;
  const save = useMutation({
    mutationFn: (enabled: boolean) => invoke('startup:set', { enabled }),
    onSuccess: (next) => queryClient.setQueryData(key, next),
  });
  return (
    <section className="rounded-2xl border border-border bg-surface p-5" data-testid="startup-settings">
      <h2 className="text-sm font-semibold">Iniciar com o Windows</h2>
      <label className="mt-4 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={status?.enabled ?? false}
          disabled={!status?.available || save.isPending}
          onChange={(e) => save.mutate(e.target.checked)}
          className="mt-1 accent-accent"
          data-testid="startup-enabled"
        />
        <span>
          Abrir o {BRAND.productName} junto com o Windows
          <span className="block text-xs text-muted">
            Abre em segundo plano, sem janela: só o ícone ao lado do relógio. Clique nele para ver a janela.
            {status && !status.available && ' Disponível só no aplicativo instalado.'}
          </span>
        </span>
      </label>
      {save.isError && (
        <p role="alert" className="mt-3 text-xs text-danger">
          Não foi possível salvar: {save.error.message}
        </p>
      )}
    </section>
  );
}
