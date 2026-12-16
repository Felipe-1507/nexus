import type { ChatEvent } from '@shared/chat';
import type { IpcResult } from '@shared/ipc-result';
import { isMobileChannel, type MobileSnapshot } from '@shared/mobile';

/**
 * No celular não há Electron: esta ponte tem a mesma forma da do preload (`window.nexus`), mas conversa com o Nexus do
 * computador pela rede. Assim a tela do celular reaproveita os componentes do chat.
 */
type Listener = (payload: unknown) => void;

const listeners = { 'chat:event': new Set<Listener>(), 'knowledge:event': new Set<Listener>() };
let onUnauthorized: () => void = () => undefined;

const fail = (message: string): IpcResult<never> => ({ ok: false, error: { code: 'INTERNAL', message } });

async function post(path: string, body?: unknown): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function call(channel: string, input: unknown): Promise<IpcResult<unknown>> {
  if (channel === 'clipboard:write') return copy((input as { text: string }).text);
  if (!isMobileChannel(channel)) return fail('Disponível só no computador.');
  let res: Response;
  try {
    res = await post(`/api/call/${channel}`, input);
  } catch {
    return fail('Sem conexão com o computador.');
  }
  if (res.status === 401) onUnauthorized();
  const body = (await res.json().catch(() => null)) as IpcResult<unknown> | { error: string } | null;
  if (res.ok && body && 'ok' in body) return body;
  return fail(body && 'error' in body && typeof body.error === 'string' ? body.error : 'O computador não respondeu.');
}

/** Copia no próprio celular. Em HTTP o navegador não oferece `navigator.clipboard`, então usa a seleção de texto. */
function copy(text: string): IpcResult<unknown> {
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  field.setSelectionRange(0, text.length);
  const ok = document.execCommand('copy');
  field.remove();
  return ok ? { ok: true, data: null } : fail('Não foi possível copiar.');
}

export function installBridge(): void {
  window.nexus = {
    invoke: call,
    on: (channel, listener) => {
      if (channel !== 'chat:event' && channel !== 'knowledge:event') return () => undefined;
      const group = listeners[channel];
      group.add(listener);
      return () => group.delete(listener);
    },
    pathsForFiles: () => [],
  } as typeof window.nexus;
}

/** `null` = o computador não respondeu. */
export async function checkSession(): Promise<boolean | null> {
  try {
    const res = await fetch('/api/session');
    return res.ok ? ((await res.json()) as { loggedIn: boolean }).loggedIn : null;
  } catch {
    return null;
  }
}

/** Entra com a senha. Devolve a mensagem de erro, ou `null` se entrou. */
export async function login(password: string): Promise<string | null> {
  try {
    const res = await post('/api/login', { password });
    if (res.ok) return null;
    return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Não foi possível entrar.';
  } catch {
    return 'Sem conexão com o computador.';
  }
}

export async function logout(): Promise<void> {
  await post('/api/logout').catch(() => undefined);
}

/** O computador manda um sinal a cada 15 s; sem nenhum por este tempo, a conexão morreu sem avisar. */
const SILENCE_MS = 40_000;
const RETRY_MS = 2_000;

/**
 * Eventos ao vivo. O iPhone derruba a conexão quando a tela apaga ou o app vai para trás: ao voltar, conecta de novo e
 * recebe o estado completo (`onSnapshot`), então nada do que aconteceu nesse meio-tempo se perde.
 */
export function connectEvents(handlers: {
  onSnapshot: (snapshot: MobileSnapshot) => void;
  onOnline: (online: boolean) => void;
  onLoggedOut: () => void;
}): () => void {
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let lastSignal = Date.now();
  let closed = false;
  onUnauthorized = handlers.onLoggedOut;

  const open = () => {
    if (closed) return;
    clearTimeout(retry);
    source?.close();
    lastSignal = Date.now();
    const current = new EventSource('/api/events');
    source = current;
    current.onmessage = (e: MessageEvent<string>) => {
      if (current !== source) return;
      lastSignal = Date.now();
      const payload = JSON.parse(e.data) as MobileSnapshot | ChatEvent;
      if (payload.type === 'snapshot') {
        handlers.onOnline(true);
        handlers.onSnapshot(payload);
      } else for (const listener of listeners['chat:event']) listener(payload);
    };
    current.addEventListener('knowledge', (e: MessageEvent<string>) => {
      if (current !== source) return;
      for (const listener of listeners['knowledge:event']) listener(JSON.parse(e.data));
    });
    current.addEventListener('ping', () => (lastSignal = Date.now()));
    current.onerror = () => {
      if (current !== source || closed) return;
      current.close();
      handlers.onOnline(false);
      void checkSession().then((loggedIn) => {
        if (closed || current !== source) return;
        if (loggedIn === false) handlers.onLoggedOut();
        else retry = setTimeout(open, RETRY_MS);
      });
    };
  };

  const onVisible = () => {
    if (document.visibilityState === 'visible') open();
  };
  const watchdog = setInterval(() => {
    if (document.visibilityState === 'visible' && Date.now() - lastSignal > SILENCE_MS) {
      handlers.onOnline(false);
      open();
    }
  }, 5_000);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', open);
  open();

  return () => {
    closed = true;
    clearTimeout(retry);
    clearInterval(watchdog);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', open);
    source?.close();
    onUnauthorized = () => undefined;
  };
}
