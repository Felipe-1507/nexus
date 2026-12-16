import { app } from 'electron';
import type { StartupStatus } from '@shared/startup';

/** Com este argumento o app abre direto em segundo plano: sem abertura animada e sem janela, só o ícone ao lado do relógio. */
export const HIDDEN_ARG = '--hidden';

/**
 * Abrir junto com o Windows. O estado é o do próprio Windows (entrada do usuário em "Aplicativos de inicialização"),
 * sem cópia nas preferências: se for desligado no Gerenciador de Tarefas, aqui aparece desligado.
 */
export function startupStatus(): StartupStatus {
  // Rodando pelo código, a entrada abriria o Electron puro.
  if (!app.isPackaged) return { available: false, enabled: false };
  const { openAtLogin, executableWillLaunchAtLogin } = app.getLoginItemSettings(entry());
  return { available: true, enabled: openAtLogin && executableWillLaunchAtLogin };
}

export function setStartup(enabled: boolean): StartupStatus {
  // `enabled` também desfaz um "Desabilitado" feito antes no Gerenciador de Tarefas.
  if (app.isPackaged) app.setLoginItemSettings({ ...entry(), openAtLogin: enabled, enabled });
  return startupStatus();
}

const entry = () => ({ path: process.execPath, args: [HIDDEN_ARG] });
