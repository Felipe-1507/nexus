import type { IpcResult } from '@shared/ipc-result';

/** Envio parado por mais tempo que isso é esquecido (a tela do celular pode ficar apagada um bom tempo). */
const IDLE_MS = 60 * 60_000;
/** Envios guardados ao mesmo tempo; o celular manda um por vez, os outros são restos. */
const MAX_OPEN = 3;

interface Upload {
  owner: string;
  chunks: Buffer[];
  received: number;
  touchedAt: number;
  result?: Promise<IpcResult<unknown>>;
}

/**
 * Anexos do celular chegando em pedaços. O iPhone derruba a conexão quando a tela apaga: ao voltar, ele pergunta quanto
 * já chegou e continua dali. Cada envio pertence ao login que o começou.
 */
export class MobileUploads {
  private readonly open = new Map<string, Upload>();

  constructor(
    private readonly maxBytes: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Quanto já chegou (0 se o envio não existe). */
  received(id: string, owner: string): number {
    return this.get(id, owner)?.received ?? 0;
  }

  /** Junta um pedaço se ele começa onde o anterior parou; repetido ou fora de ordem é ignorado. Devolve o total. */
  append(id: string, owner: string, offset: number, chunk: Buffer): number | 'too-large' {
    let upload = this.get(id, owner);
    if (!upload) {
      if (offset !== 0 || this.open.has(id)) return 0;
      this.makeRoom();
      upload = { owner, chunks: [], received: 0, touchedAt: this.now() };
      this.open.set(id, upload);
    }
    upload.touchedAt = this.now();
    if (offset !== upload.received || upload.result) return upload.received;
    if (upload.received + chunk.length > this.maxBytes) {
      this.open.delete(id);
      return 'too-large';
    }
    upload.chunks.push(chunk);
    upload.received += chunk.length;
    return upload.received;
  }

  /** Entrega o arquivo a `save` uma vez só: se a resposta se perdeu e o celular repete o pedido, volta a mesma. */
  finish(
    id: string,
    owner: string,
    size: number,
    save: (bytes: Buffer) => Promise<IpcResult<unknown>>,
  ): Promise<IpcResult<unknown>> | null {
    const upload = this.get(id, owner);
    if (!upload || upload.received !== size) return null;
    if (!upload.result) {
      upload.result = save(Buffer.concat(upload.chunks));
      upload.chunks = [];
    }
    return upload.result;
  }

  remove(id: string, owner: string): void {
    if (this.get(id, owner)) this.open.delete(id);
  }

  clear(): void {
    this.open.clear();
  }

  /** Solta a memória dos envios abandonados. */
  prune(): void {
    for (const [id, u] of this.open) if (this.now() - u.touchedAt > IDLE_MS) this.open.delete(id);
  }

  private get(id: string, owner: string): Upload | undefined {
    const upload = this.open.get(id);
    return upload?.owner === owner ? upload : undefined;
  }

  private makeRoom(): void {
    this.prune();
    while (this.open.size >= MAX_OPEN) {
      const oldest = [...this.open].sort((a, b) => a[1].touchedAt - b[1].touchedAt)[0]!;
      this.open.delete(oldest[0]);
    }
  }
}
