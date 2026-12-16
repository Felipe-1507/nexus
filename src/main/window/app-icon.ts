import path from 'node:path';
import { app, nativeImage } from 'electron';
import { BRAND } from '@shared/brand';
import { currentPalette } from './theme';

/**
 * Ícone do app para a janela, a abertura e a barra de notificação: o do pacote instalado, ou o do repositório em
 * desenvolvimento. Sem ele, rodando pelo código, o Windows mostra na barra de tarefas o ícone do executável do Electron.
 */
export function appIconPath(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'icon.png');
  return BRAND.icon ?? path.join(app.getAppPath(), 'build', 'icon.png');
}

/**
 * Ícone para a Tela de Início do iPhone: ele troca o transparente por preto e arredonda os cantos, o que cortaria a
 * ponta do logotipo. Aqui o logotipo vai menor, no meio de um fundo na cor do app.
 */
export function touchIcon(): Buffer {
  const size = 180;
  const inner = 124;
  const margin = (size - inner) / 2;
  const logo = nativeImage.createFromPath(appIconPath()).resize({ width: inner, height: inner }).toBitmap();
  const hex = Number.parseInt(currentPalette().titleBar.slice(1), 16);
  // O bitmap do Electron é BGRA, com a cor já multiplicada pela transparência.
  const background = [hex & 255, (hex >> 8) & 255, hex >> 16];
  const out = Buffer.alloc(size * size * 4, 255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inside = x >= margin && x < margin + inner && y >= margin && y < margin + inner;
      const from = inside ? ((y - margin) * inner + (x - margin)) * 4 : -1;
      const alpha = inside ? logo[from + 3]! / 255 : 0;
      for (let c = 0; c < 3; c++) {
        const ink = inside ? logo[from + c]! : 0;
        out[(y * size + x) * 4 + c] = Math.min(255, Math.round(ink + background[c]! * (1 - alpha)));
      }
    }
  }
  return nativeImage.createFromBitmap(out, { width: size, height: size }).toPNG();
}
