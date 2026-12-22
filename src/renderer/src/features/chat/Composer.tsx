import { ArrowUp, Paperclip, Square, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_PER_MESSAGE, type Attachment } from '@shared/chat';
import { cn } from '@renderer/lib/cn';
import { invoke } from '@renderer/lib/ipc';
import { AttachmentChip } from './AttachmentChip';
import { readDraft, writeDraft } from './draft';
import { saveAttachment } from './save-attachment';

/** Quanto tempo o aviso de anexo recusado fica na tela (o X fecha antes). */
const ATTACH_ERROR_MS = 8000;

interface ComposerProps {
  placeholder: string;
  disabled: boolean;
  disabledReason?: string;
  running: boolean;
  onSend: (text: string, attachments: Attachment[]) => Promise<boolean>;
  /** Workspace onde os anexos são guardados; sem ele, anexar fica desligado. */
  workspaceId?: string | null;
  /** "Editar" numa mensagem antiga: devolve o texto e os anexos ao campo. */
  prefill?: { text: string; attachments: Attachment[]; nonce: number };
  /** Chamado depois que o campo usou o `prefill`, para quem o guarda descartá-lo. */
  onPrefillUsed?: () => void;
  /** Identifica a conversa: o texto ainda não enviado fica guardado por chave (sobrevive a trocar de conversa e a recarregar). */
  draftKey?: string;
  onStop: () => void;
  /** No celular, Enter quebra a linha e só o botão envia. */
  enterSends?: boolean;
  /** Controles na linha de baixo, à esquerda do botão de enviar (ex.: seletor de modelo). */
  footer?: ReactNode;
}

/** Campo de mensagem: Enter envia, Shift+Enter quebra linha. Durante a resposta, o botão vira "Parar". */
export function Composer({
  placeholder,
  disabled,
  disabledReason,
  running,
  onSend,
  onStop,
  footer,
  workspaceId,
  prefill,
  onPrefillUsed,
  draftKey,
  enterSends = true,
}: ComposerProps) {
  const initial = useState(() => readDraft(draftKey))[0];
  const [text, setText] = useState(initial.text);
  const [attachments, setAttachments] = useState<Array<Attachment & { thumb?: string | null }>>(initial.attachments);
  const loadedKey = useRef(draftKey);
  useEffect(() => {
    if (loadedKey.current === draftKey) return;
    loadedKey.current = draftKey;
    const next = readDraft(draftKey);
    setText(next.text);
    setAttachments(next.attachments);
  }, [draftKey]);
  // Texto e anexos ainda não enviados ficam guardados: sobrevivem a sair do projeto e voltar, e a fechar o app.
  // Ao trocar de conversa, o rascunho novo (lido acima) é que vai para a chave nova, nunca o antigo.
  const latest = useRef({ key: draftKey, text, attachments });
  latest.current = { key: loadedKey.current, text, attachments };
  useEffect(() => {
    writeDraft(loadedKey.current, { text, attachments });
  }, [text, attachments]);
  // Ao sair da tela (trocar de projeto, de aba ou de Workspace), grava o que está no campo uma última vez.
  useEffect(
    () => () => {
      const { key, text: t, attachments: a } = latest.current;
      writeDraft(key, { text: t, attachments: a });
    },
    [],
  );
  const [uploading, setUploading] = useState(0);
  const [progress, setProgress] = useState(0);
  const [batch, setBatch] = useState({ index: 0, total: 0 });
  const upload = useRef<AbortController | null>(null);
  // Saiu da conversa no meio do envio: o anexo não teria onde aparecer.
  useEffect(() => () => upload.current?.abort(), [draftKey]);
  // Objeto (não texto): o mesmo aviso repetido conta como novo e reinicia o prazo para sumir.
  const [attachError, setAttachError] = useState<{ message: string } | null>(null);
  useEffect(() => {
    if (!attachError) return;
    const timer = setTimeout(() => setAttachError(null), ATTACH_ERROR_MS);
    return () => clearTimeout(timer);
  }, [attachError]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const canAttach = Boolean(workspaceId) && !disabled;

  // "Editar" numa mensagem antiga: o texto e os anexos voltam ao campo para mudar e reenviar.
  useEffect(() => {
    if (!prefill) return;
    setText(prefill.text);
    setAttachments(prefill.attachments.map((a) => ({ ...a })));
    setAttachError(null);
    ref.current?.focus();
    onPrefillUsed?.();
  }, [prefill?.nonce]);
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  // Com o Claude respondendo, dá para continuar escrevendo: a mensagem entra na fila.
  const canSend = !disabled && !sending && uploading === 0 && (text.trim().length > 0 || attachments.length > 0);

  // Cresce com o texto até o limite (max-h-48).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  async function send() {
    if (!canSend) return;
    setSending(true);
    const ok = await onSend(
      text.trim(),
      attachments.map(({ thumb: _thumb, ...a }) => a),
    );
    setSending(false);
    if (ok) {
      setText('');
      setAttachments([]);
      setAttachError(null);
    }
    ref.current?.focus();
  }

  /** Guarda os arquivos (colados, arrastados ou escolhidos) no Workspace e mostra um chip para cada um. */
  async function addFiles(files: File[]) {
    if (!workspaceId || files.length === 0) return;
    setAttachError(null);
    const controller = new AbortController();
    upload.current = controller;
    let room = ATTACHMENT_MAX_PER_MESSAGE - attachments.length;
    for (const [i, file] of files.entries()) {
      if (controller.signal.aborted) break;
      if (room <= 0) {
        setAttachError({ message: `No máximo ${ATTACHMENT_MAX_PER_MESSAGE} arquivos por mensagem.` });
        break;
      }
      if (file.size > ATTACHMENT_MAX_BYTES) {
        setAttachError({ message: `"${file.name}" passa do limite de ${ATTACHMENT_MAX_BYTES / 1024 / 1024} MB.` });
        continue;
      }
      room--;
      setUploading((n) => n + 1);
      setProgress(0);
      setBatch({ index: i + 1, total: files.length });
      try {
        const saved = await saveAttachment({
          workspaceId,
          file,
          name: file.name || (file.type === 'application/pdf' ? 'documento.pdf' : 'imagem.png'),
          signal: controller.signal,
          onProgress: setProgress,
        });
        const thumb = saved.mime.startsWith('image/')
          ? (await invoke('attachments:thumb', { workspaceId, attachment: saved })).dataUrl
          : null;
        if (controller.signal.aborted) break;
        setAttachments((list) => [...list, { ...saved, thumb }]);
      } catch (err) {
        if (controller.signal.aborted) break;
        room++;
        setAttachError({ message: err instanceof Error ? err.message : String(err) });
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  return (
    <div
      onDragOver={(e) => {
        if (!canAttach || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (!canAttach || e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        void addFiles([...e.dataTransfer.files]);
      }}
      className={cn(
        'rounded-2xl border border-border bg-surface p-2 transition-colors focus-within:border-accent/60',
        disabled && 'opacity-60',
        dragging && 'border-accent bg-accent-soft',
      )}
      data-dragging={dragging || undefined}
    >
      {(attachments.length > 0 || uploading > 0 || attachError) && (
        <div className="mb-1 flex flex-wrap items-center gap-1.5 px-1 pt-1" data-testid="composer-attachments">
          {workspaceId &&
            attachments.map((a) => (
              <AttachmentChip
                key={a.id}
                workspaceId={workspaceId}
                attachment={a}
                preloaded={a.thumb}
                onRemove={() => setAttachments((list) => list.filter((x) => x.id !== a.id))}
              />
            ))}
          {uploading > 0 && (
            <span className="flex items-center gap-1 text-xs text-muted">
              {progress >= 1
                ? 'Preparando o arquivo…'
                : `Anexando${batch.total > 1 ? ` ${batch.index} de ${batch.total}` : ''}… ${Math.floor(progress * 100)}%`}
              <button
                type="button"
                onClick={() => upload.current?.abort()}
                aria-label="Cancelar envio"
                title="Cancelar envio"
                className="shrink-0 rounded p-1.5 hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
              >
                <X size={13} />
              </button>
            </span>
          )}
          {attachError && (
            <span className="flex min-w-0 items-center gap-1 text-xs text-danger">
              <span role="alert" className="min-w-0 break-words">
                {attachError.message}
              </span>
              <button
                type="button"
                onClick={() => setAttachError(null)}
                aria-label="Fechar aviso"
                title="Fechar aviso"
                className="shrink-0 rounded p-0.5 text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
              >
                <X size={13} />
              </button>
            </span>
          )}
        </div>
      )}
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        aria-label="Escolher arquivos para anexar"
        onChange={(e) => {
          void addFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <textarea
        ref={ref}
        value={text}
        disabled={disabled}
        rows={1}
        aria-label="Mensagem"
        placeholder={running ? 'Escreva a próxima mensagem: ela entra na fila…' : placeholder}
        title={disabled ? disabledReason : undefined}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          // Print de tela ou arquivo copiado: vira anexo. Texto colado continua normal.
          if (!canAttach || e.clipboardData.files.length === 0) return;
          e.preventDefault();
          void addFiles([...e.clipboardData.files]);
        }}
        onKeyDown={(e) => {
          if (enterSends && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}
        className="block max-h-48 min-h-9 w-full resize-none bg-transparent px-2 py-2 text-sm leading-6 outline-none placeholder:text-muted"
      />
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          {workspaceId && (
            <button
              type="button"
              disabled={!canAttach}
              onClick={() => fileInput.current?.click()}
              aria-label="Anexar arquivo"
              title="Anexar arquivo (ou cole/arraste no campo)"
              className="grid size-8 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-surface-2 hover:text-text disabled:opacity-40"
            >
              <Paperclip size={15} />
            </button>
          )}
          <div className="min-w-0">{footer}</div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {running && (
            <button
              type="button"
              onClick={onStop}
              aria-label="Parar resposta"
              title="Parar resposta"
              className="grid size-8 place-items-center rounded-xl bg-text text-bg transition hover:opacity-80"
            >
              <Square size={12} fill="currentColor" />
            </button>
          )}
          {(!running || text.trim().length > 0 || attachments.length > 0) && (
            <button
              type="button"
              onClick={() => void send()}
              disabled={!canSend}
              aria-label={running ? 'Enviar para a fila' : 'Enviar mensagem'}
              title={running ? 'Enviar para a fila (começa quando a resposta atual terminar)' : undefined}
              className="grid size-8 place-items-center rounded-xl bg-accent text-white transition hover:brightness-110 disabled:opacity-40"
            >
              <ArrowUp size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
