import { Gauge } from 'lucide-react';

interface Clock {
  target_minutes: number;
  percent: number;
  status: 'on_track' | 'at_risk' | 'breached' | 'met' | 'late' | 'paused';
  remaining_minutes: number;
}
export interface TaskSla {
  policy_name: string;
  response: Clock;
  resolution: Clock;
}

const DAY = 9 * 60; // a working day is 9 hours
function span(minutes: number) {
  const abs = Math.abs(minutes);
  return abs >= DAY ? `${Math.round((abs / DAY) * 10) / 10}d` : `${Math.max(1, Math.round(abs / 60))}h`;
}

const LOOK = {
  on_track: { border: 'border-emerald-600', text: 'on track' },
  at_risk: { border: 'border-amber-500', text: 'at risk' },
  breached: { border: 'border-red-600', text: 'breached' },
  met: { border: 'border-emerald-600', text: 'met' },
  late: { border: 'border-red-600', text: 'missed' },
  paused: { border: 'border-purple-500', text: 'paused on hold' },
} as const;

/** Small SLA status for a task: resolution target first, plus the response target while work hasn't started. */
export function SlaChip({ sla }: { sla?: TaskSla | null }) {
  if (!sla) return null;
  const c = sla.resolution;
  const look = LOOK[c.status];
  const detail =
    c.status === 'met' || c.status === 'late' || c.status === 'paused'
      ? `${look.text}`
      : c.remaining_minutes >= 0
        ? `${span(c.remaining_minutes)} left`
        : `${span(c.remaining_minutes)} over`;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border-2 bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-semibold text-[color:var(--ink)]  ${look.border}`}
      title={`${sla.policy_name}: finish within ${span(c.target_minutes)} of working time — ${c.percent}% used (${look.text}). Response target: ${span(sla.response.target_minutes)}, ${LOOK[sla.response.status].text}.`}
    >
      <Gauge className="h-3 w-3" />
      SLA · {detail}
    </span>
  );
}
