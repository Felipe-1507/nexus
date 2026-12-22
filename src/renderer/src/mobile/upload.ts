import type { Attachment } from '@shared/chat';
import type { IpcResult } from '@shared/ipc-result';
import { MOBILE_CHUNK_BYTES } from '@shared/mobile';
import type { SaveAttachmentOptions } from '@renderer/features/chat/save-attachment';

/** Um pedaço que não chega neste tempo é mandado de novo. */
const CHUNK_TIMEOUT_MS = 60_000;
/** Guardar inclui converter a foto (DNG), que pode levar mais. */
const FINISH_TIMEOUT_MS = 120_000;
const RETRY_MS = 2_000;
/** Com a tela acesa, desiste depois deste tempo sem nenhum avanço. */
const GIVE_UP_MS = 3 * 60_000;

/**
 * Envia um anexo em pedaços. Quando o iPhone apaga a tela, a conexão cai e o JavaScript para; ao voltar, pergunta ao
 * computador quanto chegou e continua dali.
 */
export async function uploadAttachment(options: SaveAttachmentOptions): Promise<Attachment> {
  const { file, name, workspaceId, signal, onProgress } = options;
  const url = `/api/upload/${newId()}`;
  let offset = 0;
  let lastProgress = Date.now();
  // O tempo com a tela apagada não conta para desistir.
  const onVisibility = () => (lastProgress = Date.now());
  document.addEventListener('visibilitychange', onVisibility);
  try {
    for (;;) {
      signal.throwIfAborted();
      try {
        if (offset < file.size) {
          const res = await send(
            `${url}?offset=${offset}`,
            file.slice(offset, offset + MOBILE_CHUNK_BYTES),
            CHUNK_TIMEOUT_MS,
            signal,
          );
          const { received } = (await res.json()) as { received: number };
          if (received > offset) lastProgress = Date.now();
          offset = received;
          onProgress(offset / file.size);
        } else {
          const body = JSON.stringify({ workspaceId, name, mime: file.type, size: file.size });
          const res = await send(`${url}/finish`, body, FINISH_TIMEOUT_MS, signal);
          const result = (await res.json()) as IpcResult<Attachment> | { received: number };
          // O computador reiniciou no meio e perdeu o que tinha chegado: continua de onde ele disser.
          if ('received' in result) {
            offset = result.received;
            if (file.size === 0) throw new Refused('O arquivo está vazio.');
          } else if (result.ok) return result.data;
          else throw new Refused(result.error.message);
        }
      } catch (err) {
        signal.throwIfAborted();
        if (err instanceof Refused) throw err;
        await waitVisible(signal);
        if (Date.now() - lastProgress > GIVE_UP_MS) {
          throw new Error('Sem conexão com o computador. Tente anexar de novo.', { cause: err });
        }
        await sleep(RETRY_MS);
      }
    }
  } catch (err) {
    void fetch(`${url}/cancel`, { method: 'POST' }).catch(() => undefined);
    throw err;
  } finally {
    document.removeEventListener('visibilitychange', onVisibility);
  }
}

/** Recusa do computador: tentar de novo não adianta. */
class Refused extends Error {}

async function send(url: string, body: Blob | string, timeout: number, signal: AbortSignal): Promise<Response> {
  const attempt = new AbortController();
  const abort = () => attempt.abort();
  const timer = setTimeout(abort, timeout);
  // Ao reacender a tela, a conexão antiga já morreu: não espera o prazo dela.
  let wasHidden = document.visibilityState === 'hidden';
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') wasHidden = true;
    else if (wasHidden) abort();
  };
  signal.addEventListener('abort', abort);
  document.addEventListener('visibilitychange', onVisibility);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': typeof body === 'string' ? 'application/json' : 'application/octet-stream' },
      body,
      signal: attempt.signal,
    });
    if (res.ok) return new Response(await res.text());
    const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
    if (res.status >= 500) throw new Error(error);
    throw new Refused(error ?? 'O computador recusou o arquivo.');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    document.removeEventListener('visibilitychange', onVisibility);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Espera a tela acender. */
function waitVisible(signal: AbortSignal): Promise<void> {
  if (document.visibilityState === 'visible') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (document.visibilityState !== 'visible' && !signal.aborted) return;
      document.removeEventListener('visibilitychange', done);
      signal.removeEventListener('abort', done);
      resolve();
    };
    document.addEventListener('visibilitychange', done);
    signal.addEventListener('abort', done);
  });
}

/** `crypto.randomUUID` não existe em página HTTP; `getRandomValues`, sim. */
function newId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
