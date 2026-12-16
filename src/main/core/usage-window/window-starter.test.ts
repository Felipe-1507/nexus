import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Usage } from '@shared/usage';
import { DEFAULT_USAGE_WINDOW_SETTINGS as DEFAULTS } from '@shared/usage-window';
import { inSchedule, WindowStarter } from './window-starter';

const HOUR = 3_600_000;
/** Quarta-feira, horário do computador. */
const at = (h: number, m = 0) => new Date(2026, 11, 16, h, m).getTime();

let dir: string;
let now: number;
let reset: number | null;
let available: boolean;
const ping = vi.fn(async () => {
  reset = now + 5 * HOUR;
});
const release = vi.fn();
let starter: WindowStarter;

const usage = (): Usage => ({
  available,
  plan: 'max',
  windows: [{ id: 'five_hour', percent: 0, resetsAt: reset === null ? null : new Date(reset).toISOString() }],
  checkedAt: new Date(now).toISOString(),
});
const create = (readUsage = async () => usage()) =>
  new WindowStarter({
    file: path.join(dir, 'usage-window.json'),
    readUsage,
    ping,
    keepAwake: () => release,
    now: () => now,
  });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-window-'));
  now = at(6);
  reset = null;
  available = true;
  ping.mockClear();
  release.mockClear();
  starter = create();
});
afterEach(() => {
  starter.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('inSchedule', () => {
  it('respeita o horário e o fim de semana', () => {
    expect(inSchedule(DEFAULTS, new Date(at(6, 59)))).toBe(false);
    expect(inSchedule(DEFAULTS, new Date(at(7)))).toBe(true);
    expect(inSchedule(DEFAULTS, new Date(at(18)))).toBe(false);
    const saturday = new Date(2026, 11, 19, 9);
    expect(inSchedule(DEFAULTS, saturday)).toBe(false);
    expect(inSchedule({ ...DEFAULTS, weekdaysOnly: false }, saturday)).toBe(true);
  });
});

describe('WindowStarter', () => {
  it('desligado, não manda nada', async () => {
    now = at(8);
    await starter.tick();
    expect(ping).not.toHaveBeenCalled();
  });

  it('inicia às 7h, 12h01 e 17h02, e para no fim do dia', async () => {
    starter.setSettings({ ...DEFAULTS, enabled: true });
    const starts: string[] = [];
    for (now = at(6); now < at(23, 59); now += 60_000) {
      const before = ping.mock.calls.length;
      await starter.tick();
      if (ping.mock.calls.length > before) starts.push(new Date(now).toTimeString().slice(0, 5));
    }
    expect(starts).toEqual(['07:00', '12:01', '17:02']);
  });

  it('com uma janela em andamento, espera ela reiniciar', async () => {
    starter.setSettings({ ...DEFAULTS, enabled: true });
    reset = at(9, 30);
    now = at(7);
    await starter.tick();
    now = at(9, 30);
    await starter.tick();
    expect(ping).not.toHaveBeenCalled();
    now = at(9, 31);
    await starter.tick();
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it('sem confirmação do uso, supõe 5 horas em vez de repetir a mensagem', async () => {
    let reads = 0;
    starter = create(async () => {
      if (reads++ > 0) throw new Error('sem resposta');
      return usage();
    });
    starter.setSettings({ ...DEFAULTS, enabled: true });
    now = at(7);
    await starter.tick();
    now = at(8);
    await starter.tick();
    expect(ping).toHaveBeenCalledTimes(1);
    expect(starter.status().resetsAt).toBe(new Date(at(12)).toISOString());
  });

  it('falha aparece na tela e só tenta de novo depois de 10 minutos', async () => {
    starter.setSettings({ ...DEFAULTS, enabled: true });
    ping.mockRejectedValueOnce(new Error('limite da semana'));
    now = at(7);
    await starter.tick();
    expect(starter.status().problem).toBe('limite da semana');
    now = at(7, 5);
    await starter.tick();
    expect(ping).toHaveBeenCalledTimes(1);
    now = at(7, 10);
    await starter.tick();
    expect(ping).toHaveBeenCalledTimes(2);
    expect(starter.status().problem).toBeNull();
  });

  it('conta sem limite de plano nunca recebe a mensagem', async () => {
    available = false;
    const status = await starter.startNow();
    expect(ping).not.toHaveBeenCalled();
    expect(status.problem).toContain('limite de 5 horas');
  });

  it('o botão vale fora do horário e dois cliques mandam uma mensagem só', async () => {
    now = at(22);
    await Promise.all([starter.startNow(), starter.startNow()]);
    expect(ping).toHaveBeenCalledTimes(1);
    expect(starter.status().lastStartedAt).toBe(new Date(now).toISOString());
  });

  it('guarda as opções, e desligar libera o computador para suspender', () => {
    starter.setSettings({ ...DEFAULTS, enabled: true, from: '08:15' });
    expect(create().status().settings).toEqual({ ...DEFAULTS, enabled: true, from: '08:15' });
    starter.setSettings(DEFAULTS);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
