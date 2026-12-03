import { z } from 'zod';

/** Singleton org settings row per 02-DATA-MODEL.md §2.1. */
export interface OrganizationSettings {
  id: string;
  name: string;
  timezone: string; // IANA tz
  logo_url: string | null;
  sso_config: Record<string, unknown> | null;
}

export const updateOrganizationSettingsSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  timezone: z
    .string()
    .min(1)
    .refine(
      (tz) => {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      },
      { message: 'timezone must be a valid IANA timezone, e.g. "Asia/Kolkata"' },
    )
    .optional(),
  logo_url: z.string().url().nullable().optional(),
  /** Days a task may sit On Hold before its assignee and assigner are reminded. */
  on_hold_reminder_days: z.number().int().min(1).max(60).optional(),
});
export type UpdateOrganizationSettingsInput = z.infer<typeof updateOrganizationSettingsSchema>;
