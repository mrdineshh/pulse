import { AlertTriangle, Bell, CheckCircle2, ClipboardCheck, Clock, Megaphone } from 'lucide-react';

/** The colour and icon of a notification, the same wherever it is shown: the bell, the bubble and the full view. */
export function notifLook(type: string): { tone: string; Icon: typeof Bell } {
  if (/overdue|breach|escalat|stale|exceeded|low_activity|revoked/.test(type)) return { tone: 'coral', Icon: AlertTriangle };
  if (/hold|due_soon|due_today|grace|clock|day_end|timer|leave_notice/.test(type)) return { tone: 'amber', Icon: Clock };
  if (/approved|decided|responded|leave_ended|collab_turn/.test(type)) return { tone: 'green', Icon: CheckCircle2 };
  if (/review|approval|requested|request|marks|finish_date|backdate|needs_owner|handover/.test(type)) return { tone: 'violet', Icon: ClipboardCheck };
  if (/^group_|part_moved/.test(type)) return { tone: 'blue', Icon: Bell };
  if (/kudos|announcement|weekly|warmup/.test(type)) return { tone: 'rose', Icon: Megaphone };
  return { tone: 'blue', Icon: Bell };
}
