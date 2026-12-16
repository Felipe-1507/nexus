import { NexusError } from '@shared/ipc-result';
import type { MobileStatus } from '@shared/mobile';
import type { MobileAuth } from './mobile-auth';
import type { MobileServer } from './mobile-server';

/** Liga, desliga e protege a página do celular (Configurações → Celular). */
export class MobileService {
  private releaseAwake: (() => void) | null = null;

  constructor(
    private readonly deps: {
      auth: MobileAuth;
      server: MobileServer;
      /** Impede o computador de suspender; devolve como soltar. */
      keepAwake: () => () => void;
    },
  ) {}

  /** Ao abrir o Nexus: volta como estava. */
  async resume(): Promise<void> {
    if (this.deps.auth.enabled) await this.turnOn();
  }

  status(): MobileStatus {
    const { auth, server } = this.deps;
    return {
      enabled: auth.enabled,
      hasPassword: auth.hasPassword,
      urls: server.urls(),
      devices: auth.devices,
      problem: auth.enabled ? server.problem : null,
    };
  }

  async setEnabled(enabled: boolean): Promise<MobileStatus> {
    if (enabled && !this.deps.auth.hasPassword) throw new NexusError('VALIDATION', 'Crie uma senha antes de ligar.');
    this.deps.auth.setEnabled(enabled);
    if (enabled) await this.turnOn();
    else this.close();
    return this.status();
  }

  async setPassword(password: string): Promise<MobileStatus> {
    await this.deps.auth.setPassword(password);
    this.deps.server.closeStreams();
    return this.status();
  }

  disconnectAll(): MobileStatus {
    this.deps.auth.logoutAll();
    this.deps.server.closeStreams();
    return this.status();
  }

  close(): void {
    this.deps.server.stop();
    this.releaseAwake?.();
    this.releaseAwake = null;
  }

  private async turnOn(): Promise<void> {
    this.releaseAwake ??= this.deps.keepAwake();
    await this.deps.server.start();
  }
}
