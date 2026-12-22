// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatEvent } from '@shared/chat';
import { LiveTurns } from './live-turns';
import { MobileAuth } from './mobile-auth';
import { MobileServer } from './mobile-server';
import { tailscaleAddresses } from './tailscale-address';

const PASSWORD = 'uma senha comprida';

let dir: string;
let now: number;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-mobile-'));
  now = 1_000_000;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const newAuth = () => new MobileAuth(path.join(dir, 'mobile-access.json'), () => now);

describe('MobileAuth', () => {
  it('entra com a senha certa, sobrevive ao reinício e não guarda senha nem login em texto', async () => {
    const auth = newAuth();
    await auth.setPassword(PASSWORD);
    const login = await auth.login(PASSWORD);
    if (!login.ok) throw new Error('deveria entrar');
    const saved = fs.readFileSync(path.join(dir, 'mobile-access.json'), 'utf8');
    expect(saved).not.toContain(PASSWORD);
    expect(saved).not.toContain(login.token);
    expect(newAuth().check(login.token)).toBe(true);
    expect(auth.check('outro')).toBe(false);
  });

  it('o login vence em 30 dias, e senha nova desconecta todos', async () => {
    const auth = newAuth();
    await auth.setPassword(PASSWORD);
    const first = await auth.login(PASSWORD);
    if (!first.ok) throw new Error('deveria entrar');
    now += 31 * 24 * 60 * 60_000;
    expect(auth.check(first.token)).toBe(false);
    const second = await auth.login(PASSWORD);
    if (!second.ok) throw new Error('deveria entrar');
    await auth.setPassword('outra senha comprida');
    expect(auth.check(second.token)).toBe(false);
    expect(auth.devices).toBe(0);
  });

  it('5 erros travam por 15 minutos, mesmo com a senha certa e com tentativas simultâneas', async () => {
    const auth = newAuth();
    await auth.setPassword(PASSWORD);
    const results = await Promise.all(Array.from({ length: 8 }, () => auth.login('errada')));
    expect(results.filter((r) => !r.ok && r.reason === 'wrong')).toHaveLength(5);
    expect(await auth.login(PASSWORD)).toEqual({ ok: false, reason: 'locked' });
    now += 15 * 60_000;
    expect((await auth.login(PASSWORD)).ok).toBe(true);
  });

  it('não liga sem senha', () => {
    const auth = newAuth();
    auth.setEnabled(true);
    expect(auth.enabled).toBe(false);
  });
});

describe('tailscaleAddresses', () => {
  const ip = (address: string) => [
    { address, family: 'IPv4' as const, internal: false, netmask: '', mac: '', cidr: null },
  ];
  it('só a placa do Tailscale, na faixa dele', () => {
    expect(
      tailscaleAddresses({
        Tailscale: ip('100.80.1.2'),
        Ethernet: ip('192.168.0.10'),
        Celular: ip('100.70.0.1'),
        'Tailscale 2': ip('10.0.0.1'),
      }),
    ).toEqual(['100.80.1.2']);
  });
});

describe('LiveTurns', () => {
  it('junta o texto da resposta em andamento e esquece quando ela termina', () => {
    const turns = new LiveTurns();
    const base = { conversationId: 'c', assistantMessageId: 'a' };
    const push = (e: object) => turns.apply({ ...base, ...e } as ChatEvent);
    push({ type: 'turn-start' });
    push({ type: 'text', text: 'Olá, ' });
    push({ type: 'text', text: 'tudo bem?' });
    expect(turns.list()).toMatchObject([{ ...base, draft: 'Olá, tudo bem?' }]);
    push({ type: 'reset-draft' });
    expect(turns.list()[0]!.draft).toBe('');
    push({ type: 'turn-end' });
    expect(turns.list()).toEqual([]);
  });
});

describe('MobileServer', () => {
  let server: MobileServer;
  let auth: MobileAuth;
  let url: string;
  const dispatch = vi.fn(async () => ({ ok: true as const, data: 'feito' }));

  beforeEach(async () => {
    dispatch.mockClear();
    const staticDir = path.join(dir, 'renderer');
    fs.mkdirSync(path.join(staticDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'mobile.html'), '<html><head></head><body>celular</body></html>');
    fs.writeFileSync(path.join(staticDir, 'index.html'), 'janela do computador');
    fs.writeFileSync(path.join(staticDir, 'assets', 'a.js'), 'let a;');
    fs.writeFileSync(path.join(dir, 'icon.png'), 'png');
    auth = newAuth();
    await auth.setPassword(PASSWORD);
    server = new MobileServer({
      auth,
      port: 0,
      addresses: () => ['127.0.0.1'],
      staticDir,
      iconFile: path.join(dir, 'icon.png'),
      touchIcon: () => Buffer.from('png'),
      productName: 'Teste',
      csp: "default-src 'self'",
      headStyle: () => ':root{}',
      dispatch,
      snapshot: () => ({ type: 'snapshot', live: [], pending: [], queues: [] }),
      onError: () => undefined,
    });
    await server.start();
    url = server.urls()[0]!;
  });
  afterEach(() => server.stop());

  function request(
    method: string,
    route: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<{ status: number; body: string; cookie: string }> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        url + route,
        { method, headers: { ...(method === 'POST' ? { origin: url } : {}), ...options.headers } },
        (res) => {
          let body = '';
          res.on('data', (c: Buffer) => (body += c.toString()));
          res.on('end', () => resolve({ status: res.statusCode!, body, cookie: res.headers['set-cookie']?.[0] ?? '' }));
        },
      );
      req.on('error', reject);
      const { body } = options;
      req.end(body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    });
  }
  async function enter(): Promise<string> {
    const res = await request('POST', '/api/login', { body: { password: PASSWORD } });
    expect(res.status).toBe(200);
    expect(res.cookie).toMatch(/HttpOnly; SameSite=Strict/);
    return res.cookie.split(';')[0]!;
  }

  it('sem login não chama nada nem abre eventos', async () => {
    expect((await request('POST', '/api/call/workspaces:list')).status).toBe(401);
    expect((await request('GET', '/api/events')).status).toBe(401);
    expect((await request('POST', '/api/login', { body: { password: 'errada' } })).status).toBe(401);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('com login chama só os canais da lista', async () => {
    const cookie = await enter();
    const ok = await request('POST', '/api/call/chat:send', { headers: { cookie }, body: { text: 'oi' } });
    expect(JSON.parse(ok.body)).toEqual({ ok: true, data: 'feito' });
    expect(dispatch).toHaveBeenCalledWith('chat:send', { text: 'oi' });
    for (const channel of [
      'knowledge:write',
      'knowledge:openAttachment',
      'workspaces:setPermissionMode',
      'mobile:setPassword',
      'files:reveal',
      'constructor',
    ])
      expect((await request('POST', `/api/call/${channel}`, { headers: { cookie } })).status).toBe(404);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('recusa "sempre permitir", aceita permitir uma vez', async () => {
    const cookie = await enter();
    const respond = (decision: string) =>
      request('POST', '/api/call/permissions:respond', { headers: { cookie }, body: { requestId: 'r', decision } });
    expect((await respond('allow_always')).status).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
    expect((await respond('allow_once')).status).toBe(200);
  });

  it('recusa pedido de outro site e endereço que não é o deste computador', async () => {
    const cookie = await enter();
    const origin = 'http://site-ruim.com';
    expect((await request('POST', '/api/call/workspaces:list', { headers: { cookie, origin } })).status).toBe(403);
    expect((await request('GET', '/', { headers: { host: 'site-ruim.com' } })).status).toBe(403);
    expect((await request('GET', '/', { headers: { host: 'meu-pc.rede.ts.net' } })).status).toBe(200);
  });

  it('recusa corpo grande demais', async () => {
    const cookie = await enter();
    const body = { text: 'x'.repeat(1024 * 1024 + 1) };
    const res = await request('POST', '/api/call/chat:send', { headers: { cookie }, body }).catch(() => null);
    expect(res === null || res.status === 413).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('anexo em pedaços: continua de onde parou, ignora repetido e guarda uma vez só', async () => {
    const cookie = await enter();
    const id = 'a'.repeat(32);
    const post = async (route: string, body?: unknown, headers = { cookie }) => {
      const res = await request('POST', `/api/upload/${id}${route}`, { headers, body });
      return { status: res.status, body: JSON.parse(res.body) as unknown };
    };
    expect((await post('?offset=0', Buffer.from('abc'), { cookie: '' })).status).toBe(401);
    expect((await post('?offset=0', Buffer.from('abc'))).body).toEqual({ received: 3 });
    expect((await post('?offset=0', Buffer.from('abc'))).body).toEqual({ received: 3 });
    expect((await post('?offset=9', Buffer.from('zzz'))).body).toEqual({ received: 3 });
    expect(JSON.parse((await request('GET', `/api/upload/${id}`, { headers: { cookie } })).body)).toEqual({
      received: 3,
    });
    expect((await request('GET', `/api/upload/${id}`)).status).toBe(401);
    const end = { workspaceId: 'w', name: 'a.txt', mime: 'text/plain', size: 5 };
    expect((await post('/finish', end)).body).toEqual({ received: 3 });
    // Outro login não enxerga nem mexe neste envio.
    const other = { cookie: await enter() };
    expect((await post('?offset=3', Buffer.from('XX'), other)).body).toEqual({ received: 0 });
    expect((await post('?offset=3', Buffer.from('de'))).body).toEqual({ received: 5 });
    expect((await post('/finish', end)).body).toEqual({ ok: true, data: 'feito' });
    expect((await post('/finish', end)).body).toEqual({ ok: true, data: 'feito' });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith('attachments:save', {
      workspaceId: 'w',
      name: 'a.txt',
      mime: 'text/plain',
      data: Buffer.from('abcde').toString('base64'),
    });
  });

  it('entrega só a página do celular e os arquivos dela', async () => {
    expect((await request('GET', '/')).body).toContain('<style>:root{}</style></head>');
    expect((await request('GET', '/assets/a.js')).status).toBe(200);
    for (const route of [
      '/index.html',
      '/assets/../index.html',
      '/assets/..%2Findex.html',
      '/assets/..%5C..%5Cicon.png',
    ])
      expect((await request('GET', route)).status).toBe(404);
  });

  it('eventos: primeiro o estado, depois o que acontece; desconectar derruba', async () => {
    const cookie = await enter();
    const chunks: string[] = [];
    const closed = new Promise<void>((resolve, reject) => {
      http
        .get(`${url}/api/events`, { headers: { cookie } }, (res) => {
          res.on('data', (c: Buffer) => chunks.push(c.toString()));
          res.on('end', resolve);
        })
        .on('error', reject);
    });
    await vi.waitFor(() => expect(chunks.join('')).toContain('"type":"snapshot"'));
    server.send({ type: 'reset-draft', conversationId: 'c', assistantMessageId: 'a' });
    await vi.waitFor(() => expect(chunks.join('')).toContain('"type":"reset-draft"'));
    server.closeStreams();
    await closed;
  });
});
