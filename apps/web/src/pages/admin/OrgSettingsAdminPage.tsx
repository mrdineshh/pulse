import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check } from 'lucide-react';
import { Popup } from '../../components/ui/Popup';
import { useOrganizationSettings, useUpdateOrganizationSettings } from '../../features/admin/hooks';
import { HolidayCalendarsAdminPage } from './HolidayCalendarsAdminPage';
import { OnHoldReasonsAdminPage } from './OnHoldReasonsAdminPage';
import { ScorecardWeightsAdminPage } from './ScorecardWeightsAdminPage';
import { ContentLoader } from '../../components/ui/ContentLoader';

function OrganizationBlock() {
  const { data, isLoading } = useOrganizationSettings();
  const update = useUpdateOrganizationSettings();
  const [form, setForm] = useState<{ name: string; days: string } | null>(null);
  const org = data as { name?: string; on_hold_reminder_days?: number } | undefined;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form || !Number(form.days)) return;
    await update.mutateAsync({ name: form.name, on_hold_reminder_days: Number(form.days) } as never);
    setForm(null);
  }

  return (
    <section className="card">
      <header>
        <h2 className="row">Profile</h2>
        <button type="button" className="btn small" disabled={!org} onClick={() => setForm({ name: org?.name ?? '', days: String(org?.on_hold_reminder_days ?? 3) })}><Check className="i w-4 h-4" />Edit</button>
      </header>
      {isLoading ? <ContentLoader compact /> : (
        <>
          <dl className="facts">
            <dt>Name</dt><dd>{org?.name}</dd>
            <dt>Time zone</dt><dd>Asia/Kolkata (India time)</dd>
            <dt>Remind after on hold</dt><dd>{org?.on_hold_reminder_days ?? 3} days</dd>
          </dl>
          <p className="small muted">Every day, timer and score is counted in India time. It cannot be changed.</p>
        </>
      )}
      {form && (
        <Popup title="Edit profile" onClose={() => setForm(null)}>
          <form className="stack" onSubmit={handleSave}>
            <label className="stack" style={{ gap: 6 }}><b className="small">Organization name</b><input autoFocus className="field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="eConz Enterprise" /></label>
            <label className="stack" style={{ gap: 6 }}><b className="small">Remind after on hold (days)</b><input type="number" min={1} max={60} className="field" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></label>
            <button type="submit" className="btn primary" disabled={update.isPending || !Number(form.days)}>Save changes</button>
          </form>
        </Popup>
      )}
    </section>
  );
}

const PARTS = [
  { id: 'profile', label: 'Profile' },
  { id: 'holidays', label: 'Holidays' },
  { id: 'on-hold', label: 'On-hold reasons' },
  { id: 'scorecard', label: 'Score weights' },
] as const;

/**
 * Organisation settings, one part at a time, so the page stays short. Workflows and Priorities are their own admin areas.
 */
export function OrgSettingsAdminPage() {
  const [params, setParams] = useSearchParams();
  const part = PARTS.some((p) => p.id === params.get('part')) ? (params.get('part') as string) : 'profile';
  return (
    <div className="stack">
      <div className="seg" role="group" aria-label="Part">
        {PARTS.map((p) => (
          <button key={p.id} type="button" aria-pressed={p.id === part} onClick={() => setParams(p.id === 'profile' ? {} : { part: p.id }, { replace: true })}>{p.label}</button>
        ))}
      </div>
      {part === 'profile' && <OrganizationBlock />}
      {part === 'holidays' && <HolidayCalendarsAdminPage />}
      {part === 'on-hold' && <OnHoldReasonsAdminPage />}
      {part === 'scorecard' && <ScorecardWeightsAdminPage />}
    </div>
  );
}
