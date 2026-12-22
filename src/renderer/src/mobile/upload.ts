import type { Attachment } from '@shared/chat';
import type { IpcResult } from '@shared/ipc-result';
import { MOBILE_CHUNK_BYTES } from '@shared/mobile';
import type { SaveAttachmentOptions } from '@renderer/features/chat/save-attachment';

/** Sem nenhum byte saindo por este tempo, o pedaço é mandado de novo. */
const STALL_MS = 15_000;
/** Pedaço todo enviado e nada de resposta: pergunta ao computador, por outro pedido, se ele chegou. */
const ANSWER_MS = 4_000;
const READ_TIMEOUT_MS = 30_000;
const STATUS_TIMEOUT_MS = 10_000;
/** Guardar inclui converter a foto (DNG), que pode levar mais. */
const FINISH_TIMEOUT_MS = 120_000;
const RETRY_MS = 1_500;
/** Com a tela acesa, desiste depois deste tempo sem nenhum avanço. */
const GIVE_UP_MS = 90_000;

/**
 * Envia um anexo em pedaços. Quando o iPhone apaga a tela, a conexão cai e o JavaScript para; ao voltar, pergunta ao
 * computador quanto chegou e continua dali.
 *
 * Cada pedaço é lido para a memória antes de sair: com um trecho do próprio arquivo como corpo do pedido, o iPhone
 * enviava tudo, o computador respondia e a resposta nunca chegava à página.
 */
export async function uploadAttachment(options: SaveAttachmentOptions): Promise<Attachment> {
  const { file, name, workspaceId, signal, onProgress } = options;
  const url = `/api/upload/${newId()}`;
  let offset = 0;
  let lastProgress = Date.now();
  /** Falhas do caminho, para o registro do computador. */
  const problems: string[] = [];
  // O tempo com a tela apagada não conta para desistir.
  const onVisibility = () => (lastProgress = Date.now());
  document.addEventListener('visibilitychange', onVisibility);
  const advance = (received: number) => {
    if (received > offset) lastProgress = Date.now();
    offset = received;
    onProgress(Math.min(1, offset / file.size));
  };
  try {
    if (file.size === 0) throw new Refused('O arquivo está vazio.');
    for (;;) {
      signal.throwIfAborted();
      try {
        if (offset < file.size) {
          const chunk = await withTimeout(
            file.slice(offset, offset + MOBILE_CHUNK_BYTES).arrayBuffer(),
            READ_TIMEOUT_MS,
            'o iPhone não entregou o arquivo',
          );
          const start = offset;
          advance(
            await sendChunk(`${url}?offset=${start}`, chunk, signal, (sent) => {
              lastProgress = Date.now();
              onProgress(Math.min(0.99, (start + sent) / file.size));
            }),
          );
        } else {
          const body = JSON.stringify({ workspaceId, name, mime: file.type, size: file.size, problems });
          const result = await request<IpcResult<Attachment> | { received: number }>(
            `${url}/finish`,
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body },
            FINISH_TIMEOUT_MS,
            signal,
          );
          // O computador reiniciou no meio e perdeu o que tinha chegado: continua de onde ele disser.
          if ('received' in result) advance(result.received);
          else if (result.ok) return result.data;
          else throw new Refused(result.error.message);
        }
      } catch (err) {
        signal.throwIfAborted();
        if (err instanceof Refused) throw err;
        const reason = err instanceof Error ? err.message : String(err);
        if (problems.length < 5) problems.push(`${offset}: ${reason}`);
        await waitVisible(signal);
        if (Date.now() - lastProgress > GIVE_UP_MS) {
          throw new Error(`O envio parou (${reason}). Tente anexar de novo.`, { cause: err });
        }
        // O pedaço pode ter chegado sem a resposta voltar.
        await request<{ received: number }>(url, {}, STATUS_TIMEOUT_MS, signal)
          .then(({ received }) => advance(received))
          .catch(() => sleep(RETRY_MS));
      }
    }
  } catch (err) {
    const body = JSON.stringify({ problems: signal.aborted ? ['cancelado', ...problems] : problems });
    void fetch(`${url}/cancel`, { method: 'POST', body }).catch(() => undefined);
    throw err;
  } finally {
    document.removeEventListener('visibilitychange', onVisibility);
  }
}

/** Recusa do computador: tentar de novo não adianta. */
class Refused extends Error {}

/** Manda um pedaço e devolve quanto o computador já tem. `XMLHttpRequest` porque `fetch` não informa o andamento. */
function sendChunk(
  url: string,
  chunk: ArrayBuffer,
  signal: AbortSignal,
  onSent: (bytes: number) => void,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout>;
    // Ao reacender a tela, a conexão antiga já morreu: não espera o prazo dela.
    let wasHidden = document.visibilityState === 'hidden';
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') wasHidden = true;
      else if (wasHidden) stop(new Error('a tela apagou'));
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    const stop = (err: Error) => {
      cleanup();
      reject(err);
      xhr.abort();
    };
    const onAbort = () => stop(new Error('cancelado'));
    const wait = (ms: number, reason: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => stop(new Error(reason)), ms);
    };
    signal.addEventListener('abort', onAbort);
    document.addEventListener('visibilitychange', onVisibility);
    xhr.upload.onprogress = (e) => {
      wait(STALL_MS, 'a conexão parou');
      onSent(e.loaded);
    };
    xhr.upload.onload = () => wait(ANSWER_MS, 'sem resposta do computador');
    xhr.onerror = () => stop(new Error('a conexão caiu'));
    xhr.onload = () => {
      cleanup();
      try {
        resolve(parse<{ received: number }>(xhr.status, xhr.responseText).received);
      } catch (err) {
        reject(err as Error);
      }
    };
    xhr.open('POST', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    wait(STALL_MS, 'a conexão parou');
    xhr.send(chunk);
  });
}

async function request<T>(url: string, init: RequestInit, timeout: number, signal: AbortSignal): Promise<T> {
  const attempt = new AbortController();
  const abort = () => attempt.abort();
  const timer = setTimeout(abort, timeout);
  let wasHidden = document.visibilityState === 'hidden';
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') wasHidden = true;
    else if (wasHidden) abort();
  };
  signal.addEventListener('abort', abort);
  document.addEventListener('visibilitychange', onVisibility);
  try {
    const res = await fetch(url, { ...init, signal: attempt.signal });
    return parse<T>(res.status, await res.text());
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    document.removeEventListener('visibilitychange', onVisibility);
  }
}

function parse<T>(status: number, text: string): T {
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Resposta cortada: cai no erro abaixo.
  }
  if (status === 200 && body) return body as T;
  const error = (body as { error?: string } | null)?.error;
  if (status >= 400 && status < 500) throw new Refused(error ?? 'O computador recusou o arquivo.');
  throw new Error(error ?? `resposta ${status}`);
}

function withTimeout<T>(promise: Promise<T>, ms: number, reason: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(reason)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
