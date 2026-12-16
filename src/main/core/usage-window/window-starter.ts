import fs from 'node:fs';
import { z } from 'zod';
import { USAGE_WINDOWS, type Usage } from '@shared/usage';
import {
  DEFAULT_USAGE_WINDOW_SETTINGS,
  usageWindowSettingsSchema,
  type UsageWindowSettings,
  type UsageWindowStatus,
} from '@shared/usage-window';

const TICK_MS = 30_000;
/** Folga depois do reinício, para a mensagem não cair ainda na janela anterior. */
const AFTER_RESET_MS = 60_000;
const RETRY_MS = 10 * 60_000;

const storeSchema = z.object({
  settings: usageWindowSettingsSchema.catch(DEFAULT_USAGE_WINDOW_SETTINGS),
  lastStartedAt: z.string().nullable().catch(null),
});
type Store = z.infer<typeof storeSchema>;

/** O horário e o dia permitem iniciar uma janela agora? */
export function inSchedule(s: UsageWindowSettings, now: Date): boolean {
  if (s.weekdaysOnly && (now.getDay() === 0 || now.getDay() === 6)) return false;
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return time >= s.from && time < s.until;
}

/**
 * Inicia a janela de 5 horas do plano com uma mensagem mínima, fora das conversas: no primeiro horário do dia e de novo
 * logo depois de cada reinício, até o horário final. Antes de mandar, lê o uso (sem gastar tokens); com uma janela já
 * em andamento, só espera ela reiniciar.
 */
export class WindowStarter {
  private store: Store;
  private resetsAt: number | null = null;
  private retryAt = 0;
  private problem: string | null = null;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private releaseAwake: (() => void) | null = null;

  constructor(
    private readonly deps: {
      file: string;
      readUsage: () => Promise<Usage>;
      ping: () => Promise<void>;
      /** Impede o computador de suspender; devolve como soltar. */
      keepAwake: () => () => void;
      onInfo?: (message: string, detail?: unknown) => void;
      now?: () => number;
    },
  ) {
    let raw: unknown = {};
    try {
      raw = JSON.parse(fs.readFileSync(deps.file, 'utf8'));
    } catch {
      // primeira vez (ou arquivo ilegível): começa desligado
    }
    const parsed = storeSchema.safeParse(raw);
    this.store = parsed.success ? parsed.data : { settings: DEFAULT_USAGE_WINDOW_SETTINGS, lastStartedAt: null };
  }

  /** Ao abrir o Nexus: volta como estava. */
  resume(): void {
    if (!this.store.settings.enabled) return;
    this.releaseAwake ??= this.deps.keepAwake();
    this.timer ??= setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  close(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.releaseAwake?.();
    this.releaseAwake = null;
  }

  status(): UsageWindowStatus {
    const active = this.resetsAt !== null && this.resetsAt > this.now();
    return {
      settings: this.store.settings,
      resetsAt: active ? new Date(this.resetsAt!).toISOString() : null,
      lastStartedAt: this.store.lastStartedAt,
      problem: this.problem,
    };
  }

  setSettings(settings: UsageWindowSettings): UsageWindowStatus {
    this.save({ ...this.store, settings });
    this.retryAt = 0;
    this.problem = null;
    if (settings.enabled) this.resume();
    else this.close();
    return this.status();
  }

  /** Botão "Iniciar agora": vale em qualquer horário. */
  async startNow(): Promise<UsageWindowStatus> {
    await this.run();
    return this.status();
  }

  async tick(): Promise<void> {
    const now = this.now();
    if (!this.store.settings.enabled || !inSchedule(this.store.settings, new Date(now))) return;
    if (now < this.retryAt || (this.resetsAt !== null && now < this.resetsAt + AFTER_RESET_MS)) return;
    await this.run();
  }

  /** Uma execução por vez: o relógio e o botão nunca mandam duas mensagens. */
  private run(): Promise<void> {
    this.running ??= this.start().finally(() => (this.running = null));
    return this.running;
  }

  private async start(): Promise<void> {
    try {
      this.problem = null;
      const usage = await this.deps.readUsage();
      if (!usage.available) throw new Error('O Claude Code não informou o limite de 5 horas desta conta.');
      this.resetsAt = this.activeReset(usage);
      if (this.resetsAt !== null) return;
      await this.deps.ping();
      const startedAt = this.now();
      // Se a leitura seguinte falhar ou atrasar, supõe 5 horas: melhor esperar do que repetir a mensagem.
      this.resetsAt = startedAt + USAGE_WINDOWS.five_hour.ms;
      this.save({ ...this.store, lastStartedAt: new Date(startedAt).toISOString() });
      const confirmed = await this.deps.readUsage().then(
        (u) => this.activeReset(u),
        () => null,
      );
      if (confirmed !== null) this.resetsAt = confirmed;
      this.deps.onInfo?.('Janela de 5 horas iniciada', {
        reinicia: new Date(this.resetsAt).toISOString(),
        confirmada: confirmed !== null,
      });
    } catch (err) {
      this.retryAt = this.now() + RETRY_MS;
      this.problem = err instanceof Error ? err.message : String(err);
      this.deps.onInfo?.('Não foi possível iniciar a janela de 5 horas', { erro: this.problem });
    }
  }

  private activeReset(usage: Usage): number | null {
    const at = Date.parse(usage.windows.find((w) => w.id === 'five_hour')?.resetsAt ?? '');
    return at > this.now() ? at : null;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private save(next: Store): void {
    const tmp = `${this.deps.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, this.deps.file);
    this.store = next;
  }
}
