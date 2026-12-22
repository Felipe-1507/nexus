import type { Attachment } from '@shared/chat';
import { invoke } from '@renderer/lib/ipc';

export interface SaveAttachmentOptions {
  workspaceId: string;
  file: File;
  name: string;
  signal: AbortSignal;
  /** De 0 a 1. */
  onProgress: (fraction: number) => void;
}
type SaveAttachment = (options: SaveAttachmentOptions) => Promise<Attachment>;

/** No computador o arquivo vai inteiro para o main, sem rede no meio. */
let save: SaveAttachment = async ({ workspaceId, file, name }) =>
  invoke('attachments:save', { workspaceId, name, mime: file.type, data: await toBase64(file) });

/** O celular troca o envio por um em pedaços, que aguenta a tela apagar. */
export function setAttachmentSaver(saver: SaveAttachment): void {
  save = saver;
}

export const saveAttachment: SaveAttachment = (options) => save(options);

/** Conteúdo do arquivo em base64, sem o prefixo `data:`. */
function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });
}
