import { ChevronLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Attachment } from '@shared/chat';
import type { Workspace } from '@shared/workspace';
import { Markdown } from '@renderer/components/Markdown';
import { useChat } from '@renderer/features/chat/chat-store';
import { Composer } from '@renderer/features/chat/Composer';
import { Details, MessageItem } from '@renderer/features/chat/MessageItem';
import { PermissionCard } from '@renderer/features/chat/PermissionCard';
import { QuestionCard } from '@renderer/features/chat/QuestionCard';
import { QueueList } from '@renderer/features/chat/QueueList';
import { Thinking } from '@renderer/features/chat/Thinking';
import {
  useDequeueMessage,
  useEditQueued,
  useEnqueueMessage,
  useInterrupt,
  useMessages,
  useSendMessage,
  useSendQueuedNow,
} from '@renderer/features/chat/queries';
import { useProjects } from '@renderer/features/projects/queries';
import { useAllConversations } from './MobileChats';

const EMPTY: never[] = [];
/** Só o fim da conversa, para abrir rápido no celular; o resto entra sob demanda. */
const PAGE_SIZE = 30;

export function MobileConversation({
  workspace,
  newProjectId,
  onBack,
}: {
  workspace: Workspace;
  /** Projeto de uma conversa nova (`null` = Geral). */
  newProjectId: string | null;
  onBack: () => void;
}) {
  const id = useChat((s) => s.selected[workspace.id] ?? null);
  const messages = useMessages(id);
  const live = useChat((s) => (id ? s.live[id] : undefined));
  const queue = useChat((s) => (id ? (s.queue[id] ?? EMPTY) : EMPTY));
  const queueError = useChat((s) => (id ? s.queueError[id] : undefined));
  const request = useChat((s) => (id ? s.pending[id]?.[0] : undefined));
  const waiting = useChat((s) => (id ? (s.pending[id]?.length ?? 0) : 0));
  const prefill = useChat((s) => (id ? s.prefill[id] : undefined));
  const conversation = useAllConversations(workspace.id).data?.find((c) => c.id === id);
  const projectId = conversation ? conversation.projectId : newProjectId;
  const project = useProjects(workspace.id).data?.find((p) => p.id === projectId);
  const send = useSendMessage();
  const enqueue = useEnqueueMessage();
  const dequeue = useDequeueMessage();
  const editQueued = useEditQueued();
  const sendNow = useSendQueuedNow();
  const interrupt = useInterrupt();
  const failure = [send, enqueue, dequeue, sendNow, interrupt].find((m) => m.isError)?.error;

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [shown, setShown] = useState(PAGE_SIZE);
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.data, live?.draft, live?.activities.length, request?.id]);
  // O teclado abriu ou fechou: quem estava no fim continua no fim.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const list = messages.data ?? [];
  const hidden = Math.max(0, list.length - shown);

  async function onSend(text: string, attachments: Attachment[]): Promise<boolean> {
    stick.current = true;
    try {
      if (id && (live || queue.length > 0)) {
        await enqueue.mutateAsync({ workspaceId: workspace.id, conversationId: id, text, attachments });
      } else {
        await send.mutateAsync({
          workspaceId: workspace.id,
          conversationId: id ?? undefined,
          projectId: id ? undefined : (newProjectId ?? undefined),
          text,
          attachments,
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  return (
    <>
      <header className="flex shrink-0 items-center gap-1 border-b border-border bg-titlebar py-1 pr-4 pl-1">
        <button type="button" aria-label="Voltar" onClick={onBack} className="grid size-11 shrink-0 place-items-center">
          <ChevronLeft size={22} />
        </button>
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold">{conversation?.title ?? 'Nova conversa'}</h1>
          <p className="truncate text-xs text-muted">
            {workspace.name} · {project?.name ?? 'Geral'}
          </p>
        </div>
      </header>

      <main
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-5"
      >
        {messages.isError && (
          <p role="alert" className="text-sm text-danger">
            {messages.error.message}
          </p>
        )}
        {!id && <p className="pt-10 text-center text-sm text-muted">Escreva a primeira mensagem.</p>}
        {hidden > 0 && (
          <button
            type="button"
            onClick={() => {
              stick.current = false;
              setShown((n) => n + PAGE_SIZE);
            }}
            className="mx-auto block rounded-lg border border-border px-4 py-2 text-xs text-muted"
          >
            Mostrar mensagens anteriores ({hidden})
          </button>
        )}
        {list.slice(hidden).map((m) => (
          <MessageItem key={m.id} message={m} workspaceId={workspace.id} remote />
        ))}
        {live && (
          <div data-testid="message-live">
            {live.draft ? <Markdown>{live.draft}</Markdown> : <Thinking />}
            <Details activities={live.activities} live={live} />
          </div>
        )}
      </main>

      <div className="safe-bottom shrink-0 px-3 pt-1">
        {request &&
          (request.questions ? (
            <QuestionCard key={request.id} request={request} queued={waiting - 1} />
          ) : (
            // Regra permanente ("Sempre permitir") só no computador.
            <PermissionCard key={request.id} request={{ ...request, alwaysLabel: undefined }} queued={waiting - 1} />
          ))}
        {id && (queue.length > 0 || queueError) && (
          <QueueList
            items={queue}
            error={queueError}
            onRemove={(item) => dequeue.mutate({ conversationId: id, id: item })}
            onSendNow={(item) => sendNow.mutate({ conversationId: id, id: item })}
            onEdit={(item, text) =>
              editQueued.mutateAsync({ conversationId: id, id: item, text }).then(() => undefined)
            }
            onDismissError={() => useChat.getState().clearQueueError(id)}
          />
        )}
        {failure && (
          <p role="alert" className="mb-2 text-xs text-danger">
            {failure.message}
          </p>
        )}
        <Composer
          placeholder="Mensagem"
          disabled={false}
          running={Boolean(live)}
          enterSends={false}
          workspaceId={workspace.id}
          prefill={prefill}
          onPrefillUsed={() => id && useChat.getState().clearPrefill(id)}
          draftKey={id ?? `new:${workspace.id}:${newProjectId ?? ''}`}
          onSend={onSend}
          onStop={() => id && interrupt.mutate(id)}
        />
      </div>
    </>
  );
}
