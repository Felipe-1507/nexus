import { z } from 'zod';

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido.');

/** Início automático da janela de 5 horas do plano. */
export const usageWindowSettingsSchema = z
  .object({
    enabled: z.boolean(),
    /** Hora do primeiro início do dia (HH:MM, horário do computador). */
    from: timeSchema,
    /** A partir desta hora nada é iniciado. */
    until: timeSchema,
    /** Só de segunda a sexta. */
    weekdaysOnly: z.boolean(),
  })
  .refine((s) => s.from < s.until, { message: 'O horário final precisa ser depois do inicial.' });
export type UsageWindowSettings = z.infer<typeof usageWindowSettingsSchema>;

export const DEFAULT_USAGE_WINDOW_SETTINGS: UsageWindowSettings = {
  enabled: false,
  from: '07:00',
  until: '18:00',
  weekdaysOnly: true,
};

export const usageWindowStatusSchema = z.object({
  settings: usageWindowSettingsSchema,
  /** Reinício da janela em andamento, se conhecido (ISO 8601). */
  resetsAt: z.string().nullable(),
  /** Última janela iniciada pelo Nexus (ISO 8601). */
  lastStartedAt: z.string().nullable(),
  problem: z.string().nullable(),
});
export type UsageWindowStatus = z.infer<typeof usageWindowStatusSchema>;
