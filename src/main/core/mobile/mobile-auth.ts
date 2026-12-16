import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';

const SESSION_MS = 30 * 24 * 60 * 60_000;
const MAX_SESSIONS = 10;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;

const storeSchema = z.object({
  enabled: z.boolean().default(false),
  password: z.object({ salt: z.string(), hash: z.string() }).nullable().default(null),
  sessions: z.array(z.object({ hash: z.string(), expiresAt: z.number() })).default([]),
});
type Store = z.infer<typeof storeSchema>;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const derive = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, Buffer.from(salt, 'hex'), 64, (err, key) => (err ? reject(err) : resolve(key))),
  );

export type LoginResult = { ok: true; token: string } | { ok: false; reason: 'wrong' | 'locked' };

/**
 * Senha e logins do celular. Fica num arquivo próprio, fora das preferências (que vão no backup), e guarda só o
 * resumo da senha e dos logins, nunca os valores.
 */
export class MobileAuth {
  private store: Store = storeSchema.parse({});
  private failures = 0;
  private lockedUntil = 0;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {
    try {
      const parsed = storeSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (parsed.success) this.store = parsed.data;
    } catch {
      // primeira vez (ou arquivo ilegível): começa desligado e sem senha
    }
  }

  get enabled(): boolean {
    return this.store.enabled && this.hasPassword;
  }

  get hasPassword(): boolean {
    return this.store.password !== null;
  }

  get devices(): number {
    return this.store.sessions.filter((s) => s.expiresAt > this.now()).length;
  }

  setEnabled(enabled: boolean): void {
    this.save({ ...this.store, enabled });
  }

  /** Senha nova desconecta todos os aparelhos. */
  async setPassword(password: string): Promise<void> {
    const salt = randomBytes(16).toString('hex');
    const hash = (await derive(password, salt)).toString('hex');
    this.failures = 0;
    this.lockedUntil = 0;
    this.save({ ...this.store, password: { salt, hash }, sessions: [] });
  }

  async login(password: string): Promise<LoginResult> {
    const saved = this.store.password;
    if (this.now() < this.lockedUntil) return { ok: false, reason: 'locked' };
    if (!saved) return { ok: false, reason: 'wrong' };
    // Conta antes de conferir: tentativas simultâneas não passam do limite.
    this.failures++;
    if (this.failures >= MAX_FAILURES) {
      this.failures = 0;
      this.lockedUntil = this.now() + LOCK_MS;
    }
    const key = await derive(password, saved.salt);
    const right = timingSafeEqual(key, Buffer.from(saved.hash, 'hex'));
    // A senha trocada durante a conferência invalida a tentativa.
    if (!right || this.store.password !== saved) return { ok: false, reason: 'wrong' };
    this.failures = 0;
    this.lockedUntil = 0;
    const token = randomBytes(32).toString('base64url');
    const sessions = this.store.sessions.filter((s) => s.expiresAt > this.now()).slice(-(MAX_SESSIONS - 1));
    this.save({
      ...this.store,
      sessions: [...sessions, { hash: sha256(token), expiresAt: this.now() + SESSION_MS }],
    });
    return { ok: true, token };
  }

  check(token: string | undefined): boolean {
    if (!token) return false;
    const hash = sha256(token);
    return this.store.sessions.some((s) => s.hash === hash && s.expiresAt > this.now());
  }

  logout(token: string | undefined): void {
    if (!token) return;
    const hash = sha256(token);
    this.save({ ...this.store, sessions: this.store.sessions.filter((s) => s.hash !== hash) });
  }

  logoutAll(): void {
    this.save({ ...this.store, sessions: [] });
  }

  private save(next: Store): void {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
    this.store = next;
  }
}
