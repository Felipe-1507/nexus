import { z } from 'zod';

export const startupStatusSchema = z.object({
  /** Só o app instalado pode abrir junto com o Windows. */
  available: z.boolean(),
  enabled: z.boolean(),
});
export type StartupStatus = z.infer<typeof startupStatusSchema>;
