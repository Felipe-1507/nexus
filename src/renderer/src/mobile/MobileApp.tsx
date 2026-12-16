import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { FileText, House, MessageSquare, Orbit } from 'lucide-react';
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { BRAND } from '@shared/brand';
import { ErrorBoundary } from '@renderer/components/ErrorBoundary';
import { Button } from '@renderer/components/ui/Button';
import { useChat } from '@renderer/features/chat/chat-store';
import { useChatEvents } from '@renderer/features/chat/queries';
import { useKnowledgeEvents } from '@renderer/features/knowledge/queries';
import { workspaceColors } from '@renderer/features/workspaces/appearance';
import { useWorkspaces } from '@renderer/features/workspaces/queries';
import { checkSession, connectEvents, login, logout } from './bridge';
import { MobileChats } from './MobileChats';
import { MobileConversation } from './MobileConversation';
import { MobileHome } from './MobileHome';
import { MobileNote, MobileNotes } from './MobileNotes';
import { cn } from '@renderer/lib/cn';

// O 3D é pesado: só vem para o celular quando a galáxia é aberta.
const Galaxy = lazy(() => import('@renderer/features/galaxy/GalaxyView').then((m) => ({ default: m.Galaxy })));

type Tab = 'home' | 'chats' | 'notes' | 'galaxy';
const TABS = [
  { id: 'home', label: 'Início', Icon: House },
  { id: 'chats', label: 'Conversas', Icon: MessageSquare },
  { id: 'notes', label: 'Notas', Icon: FileText },
  { id: 'galaxy', label: 'Galáxia', Icon: Orbit },
] as const;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false, networkMode: 'always' },
    mutations: { retry: false, networkMode: 'always' },
  },
});

export function MobileApp() {
  return (
    <ErrorBoundary
      fallback={(error) => (
        <Centered>
          <p role="alert" className="text-sm text-danger">
            {error.message}
          </p>
          <Button onClick={() => window.location.reload()}>Recarregar</Button>
        </Centered>
      )}
    >
      <QueryClientProvider client={queryClient}>
        <Gate />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">{children}</div>;
}

type Access = 'checking' | 'offline' | 'login' | 'in';

function Gate() {
  const [access, setAccess] = useState<Access>('checking');
  const check = async () => {
    setAccess('checking');
    const loggedIn = await checkSession();
    setAccess(loggedIn === null ? 'offline' : loggedIn ? 'in' : 'login');
  };
  useEffect(() => void check(), []);

  const leave = () => {
    queryClient.clear();
    setAccess('login');
  };

  if (access === 'checking') return <Centered>Conectando…</Centered>;
  if (access === 'offline') {
    return (
      <Centered>
        <p className="text-sm text-muted">
          O computador não respondeu. Confira se ele está ligado, com o {BRAND.productName} aberto, e se o Tailscale
          está conectado neste celular.
        </p>
        <Button onClick={() => void check()}>Tentar de novo</Button>
      </Centered>
    );
  }
  if (access === 'login') return <Login onDone={() => setAccess('in')} />;
  return <Main onLoggedOut={leave} />;
}

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const failure = await login(password);
    setBusy(false);
    if (failure) setError(failure);
    else onDone();
  }

  return (
    <Centered>
      <img src="/icon.png" alt="" className="size-16" />
      <h1 className="text-xl font-semibold tracking-tight">{BRAND.productName}</h1>
      <form onSubmit={(e) => void submit(e)} className="flex w-full max-w-xs flex-col gap-3">
        {/* Para o iPhone guardar a senha junto com um nome. */}
        <input type="text" autoComplete="username" value={BRAND.productName} readOnly hidden />
        <input
          type="password"
          autoComplete="current-password"
          aria-label="Senha"
          placeholder="Senha"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-xl border border-border bg-surface px-3.5 py-3 outline-none focus:border-accent"
        />
        <Button type="submit" variant="primary" disabled={busy || password === ''} className="py-3">
          Entrar
        </Button>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Centered>
  );
}

function Main({ onLoggedOut }: { onLoggedOut: () => void }) {
  const client = useQueryClient();
  const workspaces = useWorkspaces();
  const [online, setOnline] = useState(true);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  /** `null` = lista de conversas. Numa conversa nova, o id só existe depois da primeira mensagem. */
  const [open, setOpen] = useState<{ projectId: string | null } | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  /** Notas abertas, da primeira à atual: seguir um link empilha, Voltar desempilha. */
  const [notes, setNotes] = useState<string[]>([]);
  useChatEvents();
  useKnowledgeEvents();

  useEffect(
    () =>
      connectEvents({
        onSnapshot: (snapshot) => {
          useChat.getState().restore(snapshot);
          // O que terminou enquanto o celular estava fora já está gravado no computador.
          void client.invalidateQueries();
        },
        onOnline: setOnline,
        onLoggedOut,
      }),
    [client],
  );

  const list = workspaces.data?.workspaces ?? [];
  const workspace = list.find((w) => w.id === (workspaceId ?? workspaces.data?.activeId)) ?? list[0];
  const note = notes[notes.length - 1];
  const openNote = (path: string) => setNotes((stack) => (stack[stack.length - 1] === path ? stack : [...stack, path]));
  const openConversation = (conversationId: string | null, projectId: string | null) => {
    if (!workspace) return;
    useChat.getState().select(workspace.id, conversationId);
    setOpen({ projectId });
  };

  const enterWorkspace = (id: string) => {
    setWorkspaceId(id);
    setTab('chats');
  };

  return (
    <div className="flex h-full flex-col bg-bg text-text" data-testid="mobile-app" data-online={online}>
      <div className="safe-top shrink-0 bg-titlebar">
        {!online && (
          <p role="status" className="bg-danger/15 px-4 py-1.5 text-center text-xs text-danger">
            Sem conexão com o computador. Tentando de novo…
          </p>
        )}
      </div>
      {workspaces.isError && (
        <p role="alert" className="p-4 text-sm text-danger">
          {workspaces.error.message}
        </p>
      )}
      {workspace && open && (
        <MobileConversation
          workspace={workspace}
          newProjectId={open.projectId}
          onBack={() => {
            useChat.getState().select(workspace.id, null);
            setOpen(null);
          }}
        />
      )}
      {workspace && !open && (
        // A nota cobre a aba sem desmontá-la: ao voltar, a lista e a câmera da galáxia estão onde estavam.
        <div className="relative flex min-h-0 flex-1 flex-col">
          {tab === 'home' && (
            <MobileHome
              workspaces={list}
              onWorkspace={enterWorkspace}
              onOpen={(id, conversation) => {
                setWorkspaceId(id);
                useChat.getState().select(id, conversation.id);
                setOpen({ projectId: conversation.projectId });
              }}
              onLogout={() => void logout().then(onLoggedOut)}
            />
          )}
          {tab === 'chats' && (
            <MobileChats
              workspaces={list}
              workspace={workspace}
              onWorkspace={setWorkspaceId}
              onOpen={openConversation}
            />
          )}
          {tab === 'notes' && <MobileNotes key={workspace.id} workspaceId={workspace.id} onOpen={openNote} />}
          {tab === 'galaxy' && (
            <Suspense fallback={<Centered>Carregando a galáxia…</Centered>}>
              <Galaxy
                key={workspace.id}
                workspaceId={workspace.id}
                knowledgeDir={workspace.knowledgeDir}
                sun={{ name: workspace.name, color: workspaceColors[workspace.color].hex }}
                mode="panel"
                remote={{ onOpenNote: openNote, onOpenConversation: openConversation }}
              />
            </Suspense>
          )}
          <nav
            aria-label="Áreas"
            className="tabbar glass absolute inset-x-4 z-5 mx-auto flex max-w-sm rounded-full p-1"
          >
            <span
              aria-hidden
              className="glass-lens absolute inset-y-1 left-1 rounded-full"
              style={{
                width: `calc((100% - 0.5rem) / ${TABS.length})`,
                transform: `translateX(${TABS.findIndex((t) => t.id === tab) * 100}%)`,
              }}
            />
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? 'page' : undefined}
                onClick={() => setTab(id)}
                className={cn(
                  'relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-medium transition-[color,scale] duration-200 active:scale-90',
                  tab === id ? 'text-accent' : 'text-text/75',
                )}
              >
                <Icon size={20} />
                {label}
              </button>
            ))}
          </nav>
          {note !== undefined && (
            <div className="absolute inset-0 z-10 flex flex-col bg-bg">
              <MobileNote
                key={note}
                workspaceId={workspace.id}
                path={note}
                onOpen={openNote}
                onBack={() => setNotes((stack) => stack.slice(0, -1))}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
