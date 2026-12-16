import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Folder, Layers, LogOut, MessageSquarePlus, Network } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { Conversation } from '@shared/chat';
import type { Workspace } from '@shared/workspace';
import { useChat } from '@renderer/features/chat/chat-store';
import { GENERAL, projectActivity, type ProjectActivity } from '@renderer/features/projects/project-activity';
import { ActivityMark, isNetworkPath } from '@renderer/features/projects/ProjectList';
import { useProjects } from '@renderer/features/projects/queries';
import { WorkspaceAvatar } from '@renderer/features/workspaces/appearance';
import { cn } from '@renderer/lib/cn';
import { invoke } from '@renderer/lib/ipc';
import { formatMessageTime } from '@renderer/lib/format-time';

/** Conversas do Workspace (as de todos os projetos juntas), da mais recente para a mais antiga. */
export function useAllConversations(workspaceId: string) {
  return useQuery({
    queryKey: ['conversations', workspaceId, 'todas'],
    queryFn: () => invoke('conversations:list', { workspaceId }),
  });
}

/** Quantas conversas cada pasta mostra antes de "Mostrar todas". */
const FOLDER_ROWS = 6;
const FOLDERS_KEY = 'nexus.mobile.folders';

function readFolders(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** Como na barra lateral do computador: Workspaces em cima, "Geral" e os projetos como pastas, com as conversas dentro. */
export function MobileHome({
  workspaces,
  workspace,
  onWorkspace,
  onOpen,
  onLogout,
}: {
  workspaces: Workspace[];
  workspace: Workspace;
  onWorkspace: (id: string) => void;
  onOpen: (conversationId: string | null, projectId: string | null) => void;
  onLogout: () => void;
}) {
  const projects = useProjects(workspace.id);
  const conversations = useAllConversations(workspace.id);
  const live = useChat((s) => s.live);
  const pending = useChat((s) => s.pending);
  const unread = useChat((s) => s.unread);
  const [folders, setFolders] = useState(readFolders);

  const all = conversations.data;
  const activity = useMemo(
    () => projectActivity(new Map((all ?? []).map((c) => [c.id, c.projectId])), live, pending, unread),
    [all, live, pending, unread],
  );
  // Até a pessoa abrir ou fechar uma pasta, só a da conversa mais recente vem aberta.
  const latest = all?.[0]?.projectId ?? null;

  function toggle(key: string, open: boolean) {
    const next = { ...folders, [key]: open };
    setFolders(next);
    try {
      localStorage.setItem(FOLDERS_KEY, JSON.stringify(next));
    } catch {
      // sem persistência
    }
  }

  function folder(projectId: string | null, name: string, icon: ReactNode) {
    const key = `${workspace.id}:${projectId ?? GENERAL}`;
    const open = folders[key] ?? projectId === latest;
    return (
      <FolderItem
        key={key}
        name={name}
        icon={icon}
        open={open}
        onToggle={() => toggle(key, !open)}
        conversations={(all ?? []).filter((c) => c.projectId === projectId)}
        activity={activity[projectId ?? GENERAL]}
        onOpen={(id) => onOpen(id, projectId)}
      />
    );
  }

  const error = conversations.error ?? projects.error;

  return (
    <>
      <header className="flex shrink-0 items-center border-b border-border bg-titlebar">
        <ul className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-3 py-2" aria-label="Workspaces">
          {workspaces.map((w) => (
            <li key={w.id} className="shrink-0">
              <button
                type="button"
                aria-current={w.id === workspace.id ? 'true' : undefined}
                onClick={() => onWorkspace(w.id)}
                className={cn(
                  'flex items-center gap-2 rounded-xl px-2.5 py-2 text-sm',
                  w.id === workspace.id ? 'bg-surface-2 font-medium text-text' : 'text-muted',
                )}
              >
                <WorkspaceAvatar color={w.color} icon={w.icon} />
                {w.name}
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          aria-label="Sair"
          onClick={onLogout}
          className="grid size-11 shrink-0 place-items-center border-l border-border text-muted"
        >
          <LogOut size={18} />
        </button>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        {error && (
          <p role="alert" className="p-3 text-sm text-danger">
            {error.message}
          </p>
        )}
        {conversations.isSuccess && projects.isSuccess && (
          <ul className="space-y-1" aria-label="Pastas de conversas">
            {folder(null, 'Geral', <Layers size={17} />)}
            {projects.data.map((p) =>
              folder(p.id, p.name, isNetworkPath(p.path) ? <Network size={17} /> : <Folder size={17} />),
            )}
          </ul>
        )}
      </main>
    </>
  );
}

function FolderItem({
  name,
  icon,
  open,
  onToggle,
  conversations,
  activity,
  onOpen,
}: {
  name: string;
  icon: ReactNode;
  open: boolean;
  onToggle: () => void;
  conversations: Conversation[];
  activity?: ProjectActivity;
  onOpen: (conversationId: string | null) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? conversations : conversations.slice(0, FOLDER_ROWS);
  return (
    <li data-testid="mobile-folder">
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-3 pr-2 pl-2 text-left active:bg-surface-2"
        >
          <ChevronRight size={15} className={cn('shrink-0 text-muted transition-transform', open && 'rotate-90')} />
          <span className={cn('shrink-0', open ? 'text-accent' : 'text-muted')}>{icon}</span>
          <span className="truncate text-[15px] font-medium">{name}</span>
          {activity && <ActivityMark activity={activity} />}
          <span className={cn('shrink-0 text-xs text-muted', !activity && 'ml-auto')}>{conversations.length}</span>
        </button>
        <button
          type="button"
          aria-label={`Nova conversa em ${name}`}
          onClick={() => onOpen(null)}
          className="grid size-11 shrink-0 place-items-center text-muted active:text-accent"
        >
          <MessageSquarePlus size={18} />
        </button>
      </div>
      {open && (
        <ul className="mb-2 ml-[1.05rem] border-l border-border pl-2">
          {shown.map((c) => (
            <ConversationRow key={c.id} conversation={c} onOpen={() => onOpen(c.id)} />
          ))}
          {conversations.length === 0 && <li className="px-3 py-2 text-sm text-muted">Nenhuma conversa ainda.</li>}
          {conversations.length > shown.length && (
            <li>
              <button type="button" onClick={() => setAll(true)} className="px-3 py-2.5 text-xs text-accent">
                Mostrar todas ({conversations.length})
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

function ConversationRow({ conversation: c, onOpen }: { conversation: Conversation; onOpen: () => void }) {
  const waiting = useChat((s) => (s.pending[c.id]?.length ?? 0) > 0);
  const running = useChat((s) => Boolean(s.live[c.id]));
  const unread = useChat((s) => Boolean(s.unread[c.id]));
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left active:bg-surface-2"
        data-testid="mobile-conversation"
      >
        {unread && !waiting && !running && (
          <span aria-label="Resposta nova" className="size-2 shrink-0 rounded-full bg-accent" />
        )}
        <span className="min-w-0 flex-1 truncate text-sm">{c.title}</span>
        <span className={cn('shrink-0 text-[11px]', waiting ? 'text-danger' : running ? 'text-accent' : 'text-muted')}>
          {waiting ? 'Esperando você' : running ? 'Respondendo…' : formatMessageTime(c.updatedAt)}
        </span>
      </button>
    </li>
  );
}
