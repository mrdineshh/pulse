import { useState } from 'react';
import { roleLabel } from '@taskapp/shared-types';
import type { ReportExportFormat, ReportFrequency } from '@taskapp/shared-types';
import { useCreateReportSchedule, useDeleteReportSchedule, useReportSchedules, useUpdateReportSchedule } from './hooks';
import { useRoles } from '../admin/hooks';
import { NeuSelect } from '../../components/NeuSelect';

const FREQUENCIES: ReportFrequency[] = ['daily', 'weekly', 'monthly'];
const FORMATS: ReportExportFormat[] = ['csv', 'xlsx', 'pdf'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Scheduled email delivery for a SavedReport (docs/05-FEATURES.md §3.4) — owner/admin only. */
/** Half-hour slots across the 8 AM to 8 PM sending window (a time saved earlier outside it is still listed). */
function sendTimes(current: string) {
  const label = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  const out: { value: string; label: string }[] = [];
  for (let m = 8 * 60; m <= 20 * 60; m += 30) { const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; out.push({ value: t, label: label(t) }); }
  if (current && !out.some((o) => o.value === current)) out.unshift({ value: current, label: label(current) });
  return out;
}

export function ReportScheduleSection({ reportId }: { reportId: string }) {
  const { data: schedules } = useReportSchedules(reportId);
  const { data: roles } = useRoles();
  const createSchedule = useCreateReportSchedule(reportId);
  const updateSchedule = useUpdateReportSchedule(reportId);
  const deleteSchedule = useDeleteReportSchedule(reportId);

  const [frequency, setFrequency] = useState<ReportFrequency>('weekly');
  const [sendAt, setSendAt] = useState('09:30');
  const [dayOfWeek, setDayOfWeek] = useState('1');
  const [dayOfMonth, setDayOfMonth] = useState('1');
  const [exportFormat, setExportFormat] = useState<ReportExportFormat>('pdf');
  const [roleIds, setRoleIds] = useState<string[]>([]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await createSchedule.mutateAsync({
      frequency,
      send_at: sendAt,
      day_of_week: frequency === 'weekly' ? Number(dayOfWeek) : undefined,
      day_of_month: frequency === 'monthly' ? Number(dayOfMonth) : undefined,
      recipient_user_ids: [],
      recipient_role_ids: roleIds,
      export_format: exportFormat,
    });
    setRoleIds([]);
  }

  return (
    <div className="neu-card !p-4">
      <h2 className="mb-3 text-sm font-medium text-[color:var(--ink-2)]">Scheduled delivery</h2>

      <div className="mb-4 space-y-2">
        {schedules?.map((s) => (
          <div key={s.id} className="flex items-center justify-between rounded-xl border border-[color:var(--line)] bg-[var(--surface-2)] px-3 py-2 text-sm">
            <span className="text-[color:var(--ink-2)]">
              {s.frequency} at {s.send_at} (organisation time)
              {s.frequency === 'weekly' && s.day_of_week !== null ? ` (${WEEKDAYS[s.day_of_week]})` : ''}
              {s.frequency === 'monthly' && s.day_of_month !== null ? ` (day ${s.day_of_month})` : ''} · {s.export_format.toUpperCase()} ·{' '}
              {s.recipient_role_ids.length} role(s)
            </span>
            <div className="flex gap-3">
              <button
                onClick={() => updateSchedule.mutate({ scheduleId: s.id, data: { is_active: !s.is_active } })}
                className="text-xs text-brand-700 dark:text-brand-300 hover:underline"
              >
                {s.is_active ? 'Active' : 'Paused'}
              </button>
              <button onClick={() => deleteSchedule.mutate(s.id)} className="text-xs text-red-600 dark:text-red-400 hover:underline">
                Remove
              </button>
            </div>
          </div>
        ))}
        {schedules?.length === 0 && <p className="text-xs text-[color:var(--ink-3)]">No scheduled delivery configured.</p>}
      </div>

      <form onSubmit={handleCreate} className="flex flex-wrap items-end gap-3 border-t border-[color:var(--line)] pt-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-[color:var(--ink-3)]">Frequency</label>
          <NeuSelect
            value={frequency}
            onChange={(v) => setFrequency(v as ReportFrequency)}
            options={FREQUENCIES.map((f) => ({ value: f, label: f }))}
            compact
            style={{ minWidth: '7rem' }}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[color:var(--ink-3)]">Send at (organisation time)</label>
          <NeuSelect compact value={sendAt} onChange={setSendAt} options={sendTimes(sendAt)} style={{ minWidth: '9rem' }} />
          <span className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Sent between 8:00 AM and 8:00 PM</span>
        </div>
        {frequency === 'weekly' && (
          <div>
            <label className="mb-1 block text-xs font-medium text-[color:var(--ink-3)]">Day</label>
            <NeuSelect
              value={dayOfWeek}
              onChange={setDayOfWeek}
              options={WEEKDAYS.map((label, i) => ({ value: String(i), label }))}
              compact
              style={{ minWidth: '6.5rem' }}
            />
          </div>
        )}
        {frequency === 'monthly' && (
          <div>
            <label className="mb-1 block text-xs font-medium text-[color:var(--ink-3)]">Day of month</label>
            <input
              type="number"
              min={1}
              max={31}
              value={dayOfMonth}
              onChange={(e) => setDayOfMonth(e.target.value)}
              className="w-20 neu-input !py-1 text-xs"
            />
          </div>
        )}
        <div>
          <label className="mb-1 block text-xs font-medium text-[color:var(--ink-3)]">Format</label>
          <NeuSelect
            value={exportFormat}
            onChange={(v) => setExportFormat(v as ReportExportFormat)}
            options={FORMATS.map((f) => ({ value: f, label: f.toUpperCase() }))}
            compact
            style={{ minWidth: '6.5rem' }}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[color:var(--ink-3)]">Recipient roles</label>
          <div className="flex flex-wrap gap-1 max-w-xs pt-0.5">
            {roles?.map((r) => {
              const isSelected = roleIds.includes(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setRoleIds(isSelected ? roleIds.filter((id) => id !== r.id) : [...roleIds, r.id]);
                  }}
                  className={`text-[11px] px-2 py-0.5 rounded-lg transition-all font-medium ${
                    isSelected
                      ? "border-2 border-blue-600 bg-[var(--surface)] text-[color:var(--ink)] "
                      : "bg-[var(--neu-bg)] text-[var(--text-muted)] hover:bg-[rgba(37,99,235,0.06)] border-2 border-transparent"
                  }`}
                  style={!isSelected ? {
                    boxShadow: "1px 1px 3px var(--neu-dark), -1px -1px 3px var(--neu-light)",
                  } : undefined}
                >
                  {roleLabel(r.name)}
                </button>
              );
            })}
          </div>
        </div>
        <button type="submit" className="btn-primary !py-1.5 !px-3 text-xs">
          Add schedule
        </button>
      </form>
    </div>
  );
}
