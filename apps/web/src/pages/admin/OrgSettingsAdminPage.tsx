import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Building, CalendarDays, Loader2, PauseCircle, Trophy } from 'lucide-react';
import { useOrganizationSettings, useUpdateOrganizationSettings } from '../../features/admin/hooks';
import { NeuSelect } from '../../components/NeuSelect';
import { HolidayCalendarsAdminPage } from './HolidayCalendarsAdminPage';
import { OnHoldReasonsAdminPage } from './OnHoldReasonsAdminPage';
import { ScorecardWeightsAdminPage } from './ScorecardWeightsAdminPage';
import { ContentLoader } from '../../components/ui/ContentLoader';

function OrganizationBlock() {
  const { data, isLoading } = useOrganizationSettings();
  const update = useUpdateOrganizationSettings();
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('');

  useEffect(() => {
    if (data) {
      setName((data as any).name ?? '');
      setTimezone((data as any).timezone ?? '');
    }
  }, [data]);

  const timezones = useMemo(() => {
    const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Asia/Kolkata', 'UTC'];
    return [...new Set(['Asia/Kolkata', ...all])].map((tz) => ({ value: tz, label: tz }));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await update.mutateAsync({ name, timezone });
  }

  return (
    <form onSubmit={handleSave} className="space-y-4 max-w-3xl">
      {isLoading ? (
        <ContentLoader compact />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Organization name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="eConz Enterprise" className="neu-input w-full" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Timezone</label>
              <NeuSelect value={timezone} onChange={setTimezone} options={timezones} placeholder="Asia/Kolkata" style={{ width: '100%' }} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
              Timers and reports use this timezone.
            </p>
            <button type="submit" disabled={update.isPending} className="btn-primary gap-1.5">
              {update.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Save changes
            </button>
          </div>
        </>
      )}
    </form>
  );
}

const PARTS = [
  { id: 'profile', label: 'Profile', hint: 'Name and timezone', icon: Building, tone: 'blue' },
  { id: 'holidays', label: 'Holidays', hint: 'Public and company leaves', icon: CalendarDays, tone: 'rose' },
  { id: 'on-hold', label: 'On-hold reasons', hint: 'Picked when pausing a task', icon: PauseCircle, tone: 'amber' },
  { id: 'scorecard', label: 'Scorecard weights', hint: 'How scores are worked out', icon: Trophy, tone: 'green' },
] as const;

/**
 * Organisation settings, one part at a time: pick a card at the top and only that part shows below,
 * so the page stays short. Workflows and Priorities are their own admin areas.
 */
export function OrgSettingsAdminPage() {
  const [params, setParams] = useSearchParams();
  const partId = PARTS.some((p) => p.id === params.get('part')) ? (params.get('part') as string) : 'profile';
  const part = PARTS.find((p) => p.id === partId)!;
  return (
    <div className="space-y-5">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {PARTS.map((p) => {
          const Icon = p.icon;
          const on = p.id === partId;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setParams(p.id === 'profile' ? {} : { part: p.id }, { replace: true })}
              aria-pressed={on}
              className={`org-part tone-${p.tone} ${on ? 'is-on' : ''}`}
            >
              <span className="org-part-ico"><Icon className="h-4 w-4" /></span>
              <span className="min-w-0 text-left">
                <span className="block break-words text-sm font-extrabold">{p.label}</span>
                <span className="block break-words text-[11px] font-semibold opacity-80">{p.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      <section className="neu-card" key={part.id}>
        <div className="card-head">
          <h2 className="flex items-center gap-2"><part.icon className="h-4 w-4" style={{ color: 'var(--brand)' }} /> {part.label}</h2>
        </div>
        {part.id === 'profile' && <OrganizationBlock />}
        {part.id === 'holidays' && <HolidayCalendarsAdminPage />}
        {part.id === 'on-hold' && <OnHoldReasonsAdminPage />}
        {part.id === 'scorecard' && <ScorecardWeightsAdminPage />}
      </section>
    </div>
  );
}
