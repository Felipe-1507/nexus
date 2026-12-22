import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { ATTACHMENT_MAX_BYTES, type ChatEvent } from '@shared/chat';
import type { KnowledgeEvent } from '@shared/knowledge';
import type { IpcResult } from '@shared/ipc-result';
import { isMobileChannel, MOBILE_CHUNK_BYTES, type MobileSnapshot } from '@shared/mobile';
import { resolveInside } from '../../fs/safe-path';
import type { MobileAuth } from './mobile-auth';
import { MobileUploads } from './mobile-uploads';

const COOKIE = 'nexus_mobile';
const COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60;
const SMALL_BODY = 1024 * 1024;
/** Anexo em base64 (4/3 do tamanho) mais a folga do JSON. */
const ATTACHMENT_BODY = Math.ceil((ATTACHMENT_MAX_BYTES * 4) / 3) + 64 * 1024;
const HEARTBEAT_MS = 15_000;
const RECHECK_MS = 15_000;
/** Celular que parou de ler (suspenso): acima disso a conexão cai, e ele refaz o estado ao voltar. */
const MAX_BUFFERED = 8 * 1024 * 1024;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

export interface MobileServerDeps {
  auth: MobileAuth;
  port: number;
  /** Endereços onde escutar agora (os do Tailscale). Nunca "todas as redes". */
  addresses: () => string[];
  /** Pasta da interface compilada (mobile.html e assets/). */
  staticDir: string;
  iconFile: string;
  /** Ícone da Tela de Início do iPhone: com fundo e folga, porque ele corta os cantos. */
  touchIcon: () => Buffer;
  productName: string;
  csp: string;
  headStyle: () => string;
  /** Executa uma chamada já filtrada pela lista de canais do celular. */
  dispatch: (channel: string, input: unknown) => Promise<IpcResult<unknown>>;
  snapshot: () => MobileSnapshot;
  onError: (message: string, err: unknown) => void;
}

class BodyTooLarge extends Error {}

/**
 * Página do Nexus para o celular. Só escuta nos endereços do Tailscale, exige login e só aceita a lista fechada de
 * canais de `MOBILE_CHANNELS`. O tráfego já vai cifrado pelo Tailscale, por isso HTTP simples.
 */
export class MobileServer {
  private readonly servers = new Map<string, http.Server>();
  /** Conexões de eventos abertas e o login de cada uma. */
  private readonly streams = new Map<ServerResponse, string>();
  private readonly uploads = new MobileUploads(ATTACHMENT_MAX_BYTES);
  private timers: Array<ReturnType<typeof setInterval>> = [];
  private problemText: string | null = null;

  constructor(private readonly deps: MobileServerDeps) {}

  get problem(): string | null {
    return this.problemText;
  }

  urls(): string[] {
    return [...this.servers.values()].flatMap((s) => {
      const a = s.address();
      return a && typeof a === 'object' ? [`http://${a.address}:${a.port}`] : [];
    });
  }

  async start(): Promise<void> {
    if (this.timers.length > 0) return;
    this.timers = [
      // O Tailscale pode conectar depois do Nexus, ou trocar de endereço.
      setInterval(() => void this.sync(), RECHECK_MS),
      setInterval(() => this.heartbeat(), HEARTBEAT_MS),
    ];
    for (const t of this.timers) t.unref();
    await this.sync();
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.closeStreams();
    this.uploads.clear();
    for (const server of this.servers.values()) {
      server.close();
      server.closeAllConnections();
    }
    this.servers.clear();
    this.problemText = null;
  }

  /** Derruba as conexões abertas (senha trocada, aparelhos desconectados). */
  closeStreams(): void {
    for (const res of this.streams.keys()) res.end();
    this.streams.clear();
  }

  send(event: ChatEvent): void {
    this.broadcast(`data: ${JSON.stringify(event)}\n\n`);
  }

  /** Notas alteradas: vai como evento de outro tipo, para não se misturar aos da conversa. */
  sendKnowledge(event: KnowledgeEvent): void {
    this.broadcast(`event: knowledge\ndata: ${JSON.stringify(event)}\n\n`);
  }

  private broadcast(data: string): void {
    for (const res of this.streams.keys()) this.write(res, data);
  }

  private async sync(): Promise<void> {
    const wanted = this.deps.addresses();
    for (const [address, server] of this.servers) {
      if (wanted.includes(address)) continue;
      this.servers.delete(address);
      server.close();
      server.closeAllConnections();
    }
    if (wanted.length === 0) {
      this.problemText = 'O Tailscale não está conectado neste computador.';
      return;
    }
    let problem: string | null = null;
    for (const address of wanted) {
      if (this.servers.has(address)) continue;
      problem = (await this.listen(address)) ?? problem;
    }
    this.problemText = problem;
  }

  private listen(address: string): Promise<string | null> {
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((err: unknown) => {
        if (res.headersSent) return res.destroy();
        // O celular apagou a tela ou saiu da rede no meio do envio: ele tenta de novo sozinho.
        if (req.destroyed && !req.complete) return;
        if (err instanceof BodyTooLarge) {
          // Sem ler o resto do que está sendo enviado.
          res.setHeader('Connection', 'close');
          return this.json(res, 413, { error: 'Arquivo ou mensagem grande demais.' });
        }
        this.deps.onError('Falha ao responder ao celular', err);
        this.json(res, 500, { error: 'Erro interno.' });
      });
    });
    this.servers.set(address, server);
    return new Promise((resolve) => {
      server.on('error', (err: NodeJS.ErrnoException) => {
        if (this.servers.get(address) === server) this.servers.delete(address);
        this.deps.onError('Página do celular', err);
        resolve(
          err.code === 'EADDRINUSE'
            ? `A porta ${this.deps.port} já está em uso por outro programa.`
            : `Não foi possível abrir a página: ${err.message}`,
        );
      });
      server.listen(this.deps.port, address, () => {
        // Desligado enquanto abria.
        if (this.servers.get(address) !== server) server.close();
        resolve(null);
      });
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedHost(req)) return this.json(res, 403, { error: 'Endereço não autorizado.' });
    const pathname = (req.url ?? '/').split('?')[0]!;

    if (req.method === 'GET') {
      if (pathname === '/api/events') return this.events(req, res);
      if (pathname === '/api/session') return this.json(res, 200, { loggedIn: this.deps.auth.check(tokenOf(req)) });
      const upload = /^\/api\/upload\/([0-9a-f]{32})$/.exec(pathname);
      if (upload) {
        const owner = tokenOf(req);
        if (!owner || !this.deps.auth.check(owner)) return this.json(res, 401, { error: 'Entre de novo.' });
        return this.json(res, 200, { received: this.uploads.received(upload[1]!, owner) });
      }
      return this.file(pathname, res);
    }
    if (req.method !== 'POST') return this.json(res, 405, { error: 'Método não aceito.' });
    // Outro site aberto no celular não pode mandar pedidos para cá.
    if (req.headers.origin !== `http://${req.headers.host}`) return this.json(res, 403, { error: 'Origem recusada.' });

    if (pathname === '/api/login') {
      const body = (await readJson(req, 4096)) as { password?: unknown } | null | undefined;
      const password = typeof body?.password === 'string' ? body.password : '';
      const result = await this.deps.auth.login(password);
      if (!result.ok) {
        const locked = result.reason === 'locked';
        return this.json(res, locked ? 429 : 401, {
          error: locked ? 'Muitas tentativas. Espere 15 minutos e tente de novo.' : 'Senha incorreta.',
        });
      }
      res.setHeader('Set-Cookie', cookie(result.token, COOKIE_MAX_AGE_S));
      return this.json(res, 200, { ok: true });
    }

    const token = tokenOf(req);
    if (!this.deps.auth.check(token)) return this.json(res, 401, { error: 'Entre de novo.' });
    if (pathname === '/api/logout') {
      this.deps.auth.logout(token);
      for (const [stream, owner] of this.streams) if (owner === token) stream.end();
      res.setHeader('Set-Cookie', cookie('', 0));
      return this.json(res, 200, { ok: true });
    }
    if (token && pathname.startsWith('/api/upload/')) return this.upload(req, res, pathname, token);
    const channel = pathname.startsWith('/api/call/') ? pathname.slice('/api/call/'.length) : '';
    if (!isMobileChannel(channel)) return this.json(res, 404, { error: 'Não encontrado.' });
    const input = await readJson(req, channel === 'attachments:save' ? ATTACHMENT_BODY : SMALL_BODY);
    // Regra permanente só se cria no computador, onde dá para ler com calma o que ela libera.
    if (
      channel === 'permissions:respond' &&
      (input as { decision?: unknown } | null | undefined)?.decision === 'allow_always'
    ) {
      return this.json(res, 403, { error: 'Pelo celular, só dá para permitir uma vez.' });
    }
    return this.json(res, 200, await this.deps.dispatch(channel, input));
  }

  /** Anexo em pedaços: `/api/upload/<id>?offset=N`, depois `/finish` (ou `/cancel`). */
  private async upload(req: IncomingMessage, res: ServerResponse, pathname: string, token: string): Promise<void> {
    const match = /^\/api\/upload\/([0-9a-f]{32})(?:\/(finish|cancel))?$/.exec(pathname);
    if (!match) return this.json(res, 404, { error: 'Não encontrado.' });
    const id = match[1]!;
    if (match[2] === 'cancel') {
      this.logUpload('Anexo do celular interrompido', await readJson(req, SMALL_BODY));
      this.uploads.remove(id, token);
      return this.json(res, 200, { ok: true });
    }
    if (match[2] === 'finish') {
      const body = ((await readJson(req, SMALL_BODY)) ?? {}) as Record<string, unknown>;
      const { workspaceId, name, mime } = body;
      this.logUpload('Anexo do celular chegou com falhas no caminho', body);
      const result = this.uploads.finish(id, token, Number(body.size), (bytes) =>
        this.deps.dispatch('attachments:save', { workspaceId, name, mime, data: bytes.toString('base64') }),
      );
      return this.json(res, 200, result ? await result : { received: this.uploads.received(id, token) });
    }
    const offset = Number(new URL(req.url!, 'http://local').searchParams.get('offset'));
    const received = this.uploads.append(id, token, offset, await readBody(req, MOBILE_CHUNK_BYTES));
    if (received === 'too-large') throw new BodyTooLarge();
    return this.json(res, 200, { received });
  }

  /** O que deu errado no celular durante o envio, contado por ele (lá não há registro). */
  private logUpload(message: string, body: unknown): void {
    const problems = (body as { problems?: unknown } | null | undefined)?.problems;
    if (!Array.isArray(problems) || problems.length === 0) return;
    this.deps.onError(
      message,
      problems
        .slice(0, 6)
        .map((p) => String(p).slice(0, 120))
        .join(' | '),
    );
  }

  private events(req: IncomingMessage, res: ServerResponse): void {
    const token = tokenOf(req);
    if (!token || !this.deps.auth.check(token)) return this.json(res, 401, { error: 'Entre de novo.' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    // Estado e inscrição no mesmo passo: nenhum evento cai entre os dois.
    this.write(res, `data: ${JSON.stringify(this.deps.snapshot())}\n\n`);
    this.streams.set(res, token);
    res.on('close', () => this.streams.delete(res));
  }

  private heartbeat(): void {
    this.uploads.prune();
    for (const [res, token] of this.streams) {
      if (this.deps.auth.check(token)) this.write(res, 'event: ping\ndata: 1\n\n');
      else res.end();
    }
  }

  private write(res: ServerResponse, data: string): void {
    if (res.writableLength > MAX_BUFFERED) {
      this.streams.delete(res);
      res.destroy();
      return;
    }
    res.write(data);
  }

  private async file(pathname: string, res: ServerResponse): Promise<void> {
    if (pathname === '/manifest.webmanifest') {
      const name = this.deps.productName;
      const icons = [{ src: '/touch-icon.png', type: 'image/png' }];
      res.setHeader('Content-Type', 'application/manifest+json');
      const app = { id: '/', name, short_name: name, start_url: '/', scope: '/', display: 'standalone', icons };
      res.end(JSON.stringify(app));
      return;
    }
    if (pathname === '/icon.png') {
      const icon = await fs.promises.readFile(this.deps.iconFile);
      res.setHeader('Content-Type', 'image/png');
      res.end(icon);
      return;
    }
    if (pathname === '/touch-icon.png') {
      res.setHeader('Content-Type', 'image/png');
      res.end(this.deps.touchIcon());
      return;
    }
    const isPage = pathname === '/';
    let relative: string;
    try {
      relative = isPage ? 'mobile.html' : decodeURIComponent(pathname.slice(1));
    } catch {
      return this.json(res, 400, { error: 'Endereço inválido.' });
    }
    // Só a página do celular e os arquivos compilados da interface.
    const file = isPage
      ? resolveInside(this.deps.staticDir, relative)
      : relative.startsWith('assets/')
        ? resolveInside(path.join(this.deps.staticDir, 'assets'), relative.slice('assets/'.length))
        : null;
    const type = file ? TYPES[path.extname(file)] : undefined;
    let content: Buffer | null = null;
    if (file && type) content = await fs.promises.readFile(file).catch(() => null);
    if (!content || !type) return this.json(res, 404, { error: 'Não encontrado.' });
    res.setHeader('Content-Type', type);
    if (!isPage) {
      // O nome do arquivo muda a cada versão.
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(content);
      return;
    }
    res.setHeader('Content-Security-Policy', this.deps.csp);
    res.end(content.toString('utf8').replace('</head>', () => `<style>${this.deps.headStyle()}</style></head>`));
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
}

/**
 * Só o próprio endereço, o nome curto do computador ou o nome dele no Tailscale. Impede que um site malicioso aponte o
 * domínio dele para este endereço e converse com a página como se fosse dela.
 */
function isAllowedHost(req: IncomingMessage): boolean {
  let name: string;
  try {
    name = new URL(`http://${req.headers.host ?? ''}`).hostname;
  } catch {
    return false;
  }
  return name === req.socket.localAddress || /^[a-z0-9-]+$/i.test(name) || /^[a-z0-9.-]+\.ts\.net$/i.test(name);
}

function cookie(value: string, maxAge: number): string {
  return `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

function tokenOf(req: IncomingMessage): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE) return value;
  }
  return undefined;
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  if (Number(req.headers['content-length'] ?? 0) > limit) throw new BodyTooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new BodyTooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Corpo em JSON (vazio ou inválido = `undefined`; o contrato recusa depois). */
async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  const body = await readBody(req, limit);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return undefined;
  }
}
