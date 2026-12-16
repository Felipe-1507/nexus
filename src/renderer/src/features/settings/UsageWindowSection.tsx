import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatResetTime } from '@shared/usage';
import type { UsageWindowSettings, UsageWindowStatus } from '@shared/usage-window';
import { Button } from '@renderer/components/ui/Button';
import { refreshUsage } from '@renderer/features/claude/usage';
import { invoke } from '@renderer/lib/ipc';

const key = ['usage-window'] as const;

/** Configurações → Janela de 5 horas: inicia o contador do plano no horário escolhido ou na hora. */
export function UsageWindowSection() {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: key,
    queryFn: () => invoke('usageWindow:status'),
    refetchInterval: 30_000,
  }).data;
  const onSuccess = (next: UsageWindowStatus) => queryClient.setQueryData(key, next);
  const save = useMutation({
    mutationFn: (settings: UsageWindowSettings) => invoke('usageWindow:setSettings', settings),
    onSuccess,
  });
  const start = useMutation({
    mutationFn: () => invoke('usageWindow:start'),
    onSuccess: (next) => {
      onSuccess(next);
      void refreshUsage(queryClient);
    },
  });
  const settings = status?.settings;
  const change = (patch: Partial<UsageWindowSettings>) => settings && save.mutate({ ...settings, ...patch });
  const problem = save.error?.message ?? start.error?.message ?? status?.problem;
  const now = Date.now();

  return (
    <section className="rounded-2xl border border-border bg-surface p-5" data-testid="usage-window-settings">
      <h2 className="text-sm font-semibold">Janela de 5 horas</h2>
      <p className="mt-1 text-xs leading-5 text-muted">
        O limite de 5 horas do plano só começa a contar na primeira mensagem. Aqui ele começa com uma mensagem mínima ao
        modelo Haiku, fora das suas conversas.
      </p>
      {settings && (
        <div className="mt-4 space-y-4 text-sm">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={settings.enabled}
              disabled={save.isPending}
              onChange={(e) => change({ enabled: e.target.checked })}
              className="mt-1 accent-accent"
              data-testid="usage-window-enabled"
            />
            <span>
              Iniciar sozinho
              <span className="block text-xs text-muted">
                No primeiro horário e de novo 1 minuto depois de cada reinício, até o horário final. O computador
                precisa estar ligado e o aplicativo aberto (pode ser em segundo plano). Enquanto estiver ligado, o
                computador não suspende sozinho.
              </span>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-6 text-xs">
            <TimeField label="Das" value={settings.from} onSave={(from) => change({ from })} />
            <TimeField label="até" value={settings.until} onSave={(until) => change({ until })} />
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.weekdaysOnly}
                disabled={save.isPending}
                onChange={(e) => change({ weekdaysOnly: e.target.checked })}
                className="accent-accent"
              />
              Só de segunda a sexta
            </label>
          </div>
          <div className="flex items-center gap-3">
            <Button disabled={start.isPending} onClick={() => start.mutate()} data-testid="usage-window-start">
              {start.isPending ? 'Iniciando…' : 'Iniciar agora'}
            </Button>
            <span className="text-xs text-muted">
              {status.resetsAt
                ? `Já está contando: reinicia ${formatResetTime(status.resetsAt, now)}.`
                : status.lastStartedAt && `Último início: ${new Date(status.lastStartedAt).toLocaleString('pt-BR')}.`}
            </span>
          </div>
        </div>
      )}
      {problem && (
        <p role="alert" className="mt-3 text-xs text-danger">
          {problem}
        </p>
      )}
    </section>
  );
}

/** Salva ao sair do campo: durante a digitação o horário passa por valores que não valem. */
function TimeField({ label, value, onSave }: { label: string; value: string; onSave: (value: string) => void }) {
  return (
    <label className="flex items-center gap-2">
      {label}
      <input
        key={value}
        type="time"
        defaultValue={value}
        onBlur={(e) => e.target.value && e.target.value !== value && onSave(e.target.value)}
        className="rounded-lg border border-border bg-bg px-2 py-1 outline-none focus:border-accent"
      />
    </label>
  );
}
