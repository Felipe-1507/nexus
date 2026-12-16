import { useQueries, useQuery } from '@tanstack/react-query';
import { ChevronRight, LogOut } from 'lucide-react';
import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { Conversation } from '@shared/chat';
import { formatResetTime, USAGE_WINDOWS, usageLevel } from '@shared/usage';
import type { Workspace } from '@shared/workspace';
import { useChat } from '@renderer/features/chat/chat-store';
import { projectActivity, type ProjectActivity } from '@renderer/features/projects/project-activity';
import { ActivityMark } from '@renderer/features/projects/ProjectList';
import { WorkspaceAvatar, workspaceColors, workspaceIcons } from '@renderer/features/workspaces/appearance';
import { cn } from '@renderer/lib/cn';
import { formatMessageTime } from '@renderer/lib/format-time';
import { invoke } from '@renderer/lib/ipc';
import { allConversationsQuery, ConversationRow } from './MobileChats';

const RECENT_ROWS = 4;

/** Tela inicial: os Workspaces em órbita do logotipo, o que pede atenção, as últimas conversas e o uso do plano. */
export function MobileHome({
  workspaces,
  onWorkspace,
  onOpen,
  onLogout,
}: {
  workspaces: Workspace[];
  onWorkspace: (id: string) => void;
  onOpen: (workspaceId: string, conversation: Conversation) => void;
  onLogout: () => void;
}) {
  const welcome = useQuery({ queryKey: ['mobile-greeting'], queryFn: () => invoke('welcome:due', { force: true }) });
  const { lists, loaded, error } = useQueries({
    queries: workspaces.map((w) => allConversationsQuery(w.id)),
    combine: (results) => ({
      lists: results.map((r) => r.data ?? []),
      loaded: results.every((r) => r.isSuccess),
      error: results.find((r) => r.error)?.error,
    }),
  });
  const live = useChat((s) => s.live);
  const pending = useChat((s) => s.pending);
  const unread = useChat((s) => s.unread);

  const all = useMemo(
    () =>
      lists
        .flatMap((list, i) => list.map((conversation) => ({ workspace: workspaces[i]!, conversation })))
        .sort((a, b) => b.conversation.updatedAt.localeCompare(a.conversation.updatedAt)),
    [lists, workspaces],
  );
  // A mesma regra das pastas, aqui agrupada por Workspace.
  const activity = useMemo(
    () => projectActivity(new Map(all.map((c) => [c.conversation.id, c.workspace.id])), live, pending, unread),
    [all, live, pending, unread],
  );
  const needsAttention = (id: string) => (pending[id]?.length ?? 0) > 0 || Boolean(live[id]) || Boolean(unread[id]);
  const attention = all.filter((c) => needsAttention(c.conversation.id));
  const recent = all.filter((c) => !needsAttention(c.conversation.id)).slice(0, RECENT_ROWS);

  const rows = (items: typeof all) => (
    <ul className="rounded-2xl border border-border bg-surface p-1">
      {items.map(({ workspace, conversation }) => (
        <ConversationRow
          key={conversation.id}
          conversation={conversation}
          leading={<WorkspaceAvatar color={workspace.color} icon={workspace.icon} />}
          onOpen={() => onOpen(workspace.id, conversation)}
        />
      ))}
    </ul>
  );

  return (
    <main className="home-sky under-tabbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden" data-testid="mobile-home">
      <header className="flex items-start gap-3 px-5 pt-3">
        <div className="min-h-14 min-w-0 flex-1">
          {welcome.data && (
            <>
              <h1 className="welcome-line text-2xl font-semibold tracking-tight">{welcome.data.greeting}</h1>
              <p className="welcome-line mt-0.5 text-sm text-muted" style={{ animationDelay: '0.1s' }}>
                {welcome.data.weekday}
              </p>
            </>
          )}
        </div>
        <button
          type="button"
          aria-label="Sair"
          onClick={onLogout}
          className="glass grid size-11 shrink-0 place-items-center rounded-full text-text/75 transition-transform active:scale-90"
        >
          <LogOut size={18} />
        </button>
      </header>

      <Orbits workspaces={workspaces} activity={activity} onWorkspace={onWorkspace} />

      <div className="space-y-6 px-4">
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error.message}
          </p>
        )}
        {attention.length > 0 && (
          <section>
            <Title>Agora</Title>
            {rows(attention)}
          </section>
        )}
        <section>
          <Title>Workspaces</Title>
          <ul className="grid grid-cols-2 gap-2.5" aria-label="Workspaces">
            {workspaces.map((w, i) => (
              <li key={w.id} className="min-w-0">
                <WorkspaceCard
                  workspace={w}
                  conversations={loaded ? lists[i]! : null}
                  activity={activity[w.id]}
                  onOpen={() => onWorkspace(w.id)}
                />
              </li>
            ))}
          </ul>
        </section>
        {recent.length > 0 && (
          <section>
            <Title>Continuar de onde parou</Title>
            {rows(recent)}
          </section>
        )}
        <PlanUsage />
      </div>
    </main>
  );
}

function Title({ children }: { children: string }) {
  return <h2 className="mb-2 px-1 text-xs font-medium tracking-wide text-muted uppercase">{children}</h2>;
}

function WorkspaceCard({
  workspace: w,
  conversations,
  activity,
  onOpen,
}: {
  workspace: Workspace;
  conversations: Conversation[] | null;
  activity?: ProjectActivity;
  onOpen: () => void;
}) {
  const last = conversations?.[0];
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="mobile-workspace"
      className="planet-card flex h-full w-full flex-col gap-3 rounded-2xl border border-border p-3.5 text-left transition-transform active:scale-[0.97]"
      style={{ '--planet': workspaceColors[w.color].hex } as CSSProperties}
    >
      <span className="flex w-full items-center">
        <WorkspaceAvatar color={w.color} icon={w.icon} size="lg" />
        {activity ? <ActivityMark activity={activity} /> : <ChevronRight size={16} className="ml-auto text-muted" />}
      </span>
      <span className="w-full min-w-0">
        <span className="block truncate text-[15px] font-medium">{w.name}</span>
        <span className="mt-0.5 block truncate text-xs text-muted">
          {conversations === null
            ? '…'
            : last
              ? `${conversations.length} ${conversations.length === 1 ? 'conversa' : 'conversas'} · ${formatMessageTime(last.updatedAt)}`
              : 'Nenhuma conversa ainda'}
        </span>
      </span>
    </button>
  );
}

/** Raios das órbitas, em fração da metade da área (a margem deixa caber o nome de cada planeta). */
const RINGS = [
  { x: 0.5, y: 0.38 },
  { x: 0.76, y: 0.62 },
  { x: 0.98, y: 0.84 },
];
const TURN_MS = 120_000;
const MARGIN = { x: 44, y: 34 };

/**
 * Todos os planetas giram na mesma velocidade e começam espalhados por igual: nunca se encontram, e continuam fáceis de
 * tocar. Com "Reduzir movimento" ligado no iPhone, ficam parados.
 */
function Orbits({
  workspaces,
  activity,
  onWorkspace,
}: {
  workspaces: Workspace[];
  activity: Record<string, ProjectActivity>;
  onWorkspace: (id: string) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const planets = useRef<Array<HTMLButtonElement | null>>([]);
  const count = workspaces.length;
  // Poucos Workspaces usam as órbitas de fora, longe do logotipo.
  const ringOf = (i: number) => RINGS[count <= 2 ? 2 - (i % 2) : 2 - (i % 3)]!;

  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    const draw = (now: number) => {
      const el = area.current;
      if (!el) return;
      const rx = el.clientWidth / 2 - MARGIN.x;
      const ry = el.clientHeight / 2 - MARGIN.y;
      for (let i = 0; i < count; i++) {
        const planet = planets.current[i];
        if (!planet) continue;
        const ring = ringOf(i);
        const angle = 2 * Math.PI * (i / count + (still ? 0 : now / TURN_MS)) + 0.6;
        const depth = Math.sin(angle); // 1 = na frente, -1 = atrás do logotipo
        planet.style.transform = `translate(-50%, -22px) translate(${Math.cos(angle) * ring.x * rx}px, ${depth * ring.y * ry}px) scale(${0.9 + depth * 0.14})`;
        planet.style.opacity = String(0.85 + depth * 0.15);
        planet.style.zIndex = depth > 0 ? '3' : '1';
      }
      if (!still) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [count]);

  return (
    <div ref={area} className="relative h-72 select-none" data-testid="mobile-orbits">
      <div aria-hidden className="home-stars absolute inset-0" />
      {RINGS.map((r, i) => (
        <div
          key={i}
          aria-hidden
          className="absolute top-1/2 left-1/2 -translate-1/2 rounded-[50%] border border-text/10"
          style={{
            width: `calc((100% - ${2 * MARGIN.x}px) * ${r.x})`,
            height: `calc((100% - ${2 * MARGIN.y}px) * ${r.y})`,
          }}
        />
      ))}
      <div aria-hidden className="home-glow absolute top-1/2 left-1/2 size-48 -translate-1/2 rounded-full" />
      <img src="/icon.png" alt="" className="absolute top-1/2 left-1/2 z-2 size-20 -translate-1/2" />
      {workspaces.map((w, i) => {
        const { Icon } = workspaceIcons[w.icon];
        const state = activity[w.id];
        return (
          <button
            key={w.id}
            ref={(el) => {
              planets.current[i] = el;
            }}
            type="button"
            aria-label={`Ir para ${w.name}`}
            onClick={() => onWorkspace(w.id)}
            className="absolute top-1/2 left-1/2 flex w-22 origin-[50%_22px] flex-col items-center gap-1"
            style={{ '--planet': workspaceColors[w.color].hex } as CSSProperties}
          >
            <span
              className={cn(
                'planet grid size-11 place-items-center rounded-full',
                state && 'planet-active',
                state === 'approval' && 'planet-waiting',
              )}
            >
              <Icon size={18} />
            </span>
            <span className="max-w-full truncate text-[11px] font-medium">{w.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Limites do plano. Sem assinatura do claude.ai (ou sem resposta do Claude Code), não aparece. */
function PlanUsage() {
  const { data } = useQuery({
    queryKey: ['usage'],
    queryFn: () => invoke('usage:get', { refresh: false }),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const windows = data?.windows.filter((w) => w.id === 'five_hour' || w.id === 'seven_day') ?? [];
  if (!data?.available || windows.length === 0) return null;
  return (
    <section data-testid="mobile-usage">
      <Title>Uso do plano</Title>
      <div className="grid grid-cols-2 gap-4 rounded-2xl border border-border bg-surface p-4">
        {windows.map((w) => {
          const percent = Math.round(w.percent);
          const level = usageLevel(w.percent);
          return (
            <div key={w.id} className="min-w-0">
              <p className="text-xs text-muted">{USAGE_WINDOWS[w.id].label}</p>
              <p className={cn('mt-0.5 text-xl font-semibold', level === 'danger' && 'text-danger')}>{percent}%</p>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-2">
                <div
                  className={cn('h-full rounded-full', level === 'danger' ? 'bg-danger' : 'bg-accent')}
                  style={{ width: `${Math.max(2, percent)}%` }}
                />
              </div>
              {w.resetsAt && (
                <p className="mt-1.5 text-[11px] text-muted">reinicia {formatResetTime(w.resetsAt, Date.now())}</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
