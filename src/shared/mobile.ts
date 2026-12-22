import { z } from 'zod';
import type { Activity, QueuedMessage } from './chat';
import type { IpcChannel } from './ipc-channels';
import type { PermissionRequest } from './permissions';

/** Porta da página para celular (só na rede do Tailscale). */
export const MOBILE_PORT = 3377;
export const MOBILE_PASSWORD_MIN = 10;
/** Tamanho de cada pedaço de um anexo enviado pelo celular. */
export const MOBILE_CHUNK_BYTES = 1024 * 1024;

export const mobilePasswordSchema = z
  .string()
  .min(MOBILE_PASSWORD_MIN, `Use uma senha com pelo menos ${MOBILE_PASSWORD_MIN} caracteres`)
  .max(200, 'Senha longa demais');

/** O que Configurações → Celular mostra. */
export const mobileStatusSchema = z.object({
  enabled: z.boolean(),
  hasPassword: z.boolean(),
  /** Endereços em que a página responde agora (vazio: desligada ou sem Tailscale). */
  urls: z.array(z.string()),
  /** Aparelhos com login válido. */
  devices: z.number().int(),
  /** Por que a página não está no ar, quando deveria estar. */
  problem: z.string().nullable(),
});
export type MobileStatus = z.infer<typeof mobileStatusSchema>;

/**
 * O que o celular pode pedir ao Nexus. Lista fechada: modo de permissão, instruções, arquivos, configurações e
 * programas do computador ficam de fora. Notas e galáxia são só para leitura.
 */
export const MOBILE_CHANNELS = [
  'workspaces:list',
  'projects:list',
  'conversations:list',
  'conversations:messages',
  'chat:send',
  'chat:interrupt',
  'chat:enqueue',
  'chat:dequeue',
  'chat:editQueued',
  'chat:sendNow',
  'attachments:save',
  'attachments:thumb',
  'permissions:respond',
  'conversations:search',
  'knowledge:tree',
  'knowledge:read',
  'knowledge:links',
  'knowledge:resolve',
  'knowledge:graph',
  'galaxy:styles',
  'galaxy:getLook',
  'welcome:due',
  'usage:get',
] as const satisfies readonly IpcChannel[];

export function isMobileChannel(value: unknown): value is (typeof MOBILE_CHANNELS)[number] {
  return typeof value === 'string' && (MOBILE_CHANNELS as readonly string[]).includes(value);
}

/** Resposta em andamento, como o celular a encontra ao abrir ou voltar para a página. */
export interface LiveSnapshot {
  conversationId: string;
  assistantMessageId: string;
  draft: string;
  activities: Activity[];
  startedAt: number;
}

/** Primeira mensagem de cada conexão de eventos: o estado de agora. Depois dela vêm só os `ChatEvent`. */
export interface MobileSnapshot {
  type: 'snapshot';
  live: LiveSnapshot[];
  pending: PermissionRequest[];
  queues: Array<{ conversationId: string; items: QueuedMessage[] }>;
}
