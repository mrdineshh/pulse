import { NeuSelect } from '../../components/NeuSelect';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Heart, Medal, Moon, Send, Sparkles, Star, Trophy } from 'lucide-react';
import type { Scorecard } from '@taskapp/shared-types';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { FirstName } from '../../components/ui/FirstName';

const TIER_COLOR: Record<string, string> = { bronze: '#0e4eb4', silver: '#64748b', gold: '#175fd4' };

/**
 * Recognition on top of marks: the medals (Gold, Silver and Bronze go to the top three of a department each month), badges and streaks worked out from what was
 * really done, and thanks from the team. None of it changes the marks.
 */
export function RecognitionCard({ userId, data, viewingOther, range, desk = false }: { userId: string; data: Scorecard; viewingOther: boolean; range?: { start: string; end: string }; /** the wide layout's card */ desk?: boolean }) {
  const qc = useQueryClient();
  const { data: rec } = useQuery({ queryKey: ['recognition', userId, range?.start, range?.end], queryFn: () => apiClient.recognition.forUser(userId, range), staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [taskId, setTaskId] = useState('');
  const give = useMutation({
    mutationFn: () => apiClient.recognition.give(userId, message.trim(), taskId || undefined),
    onSuccess: () => { toast.success(rec?.giver_is_leader ? 'Appreciation sent' : 'Thanks sent'); setMessage(''); setTaskId(''); setOpen(false); qc.invalidateQueries({ queryKey: ['recognition', userId] }); },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not send it'),
  });
  const reward = data.reward;
  const tier = reward?.tier ?? null;
  const next = reward?.next ?? null;
  const color = tier ? TIER_COLOR[tier.key] ?? '#3d5bff' : 'var(--ink-3)';
  return (
    <section className={desk ? 'card space-y-3' : 'neu-card space-y-4'}>
      {desk ? (
        <>
          <header>
            <h2 className="row"><span className="hicon hi-trophy"><Trophy className="i" /></span>{tier ? `${tier.label} level` : 'Recognition'}</h2>
            {viewingOther && rec?.can_give && <button type="button" className="btn small" onClick={() => setOpen((v) => !v)}><Heart className="i" />{rec.giver_is_leader ? 'Appreciate' : 'Say thanks'}</button>}
          </header>
          <p className="small">{next ? `${next.points_needed} more score point${next.points_needed === 1 ? '' : 's'} to reach ${next.label} (a score of ${next.min_score}).` : tier ? 'The highest level. Well done.' : 'Your medal, badges and thanks for this period.'}{reward?.provisional ? <span className="muted"> So far this period.</span> : null}</p>
        </>
      ) : (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className={`tile ${tier ? (tier.key === 'gold' ? 'tile-amber' : tier.key === 'silver' ? 'tile-sky' : 'tile-rose') : 'tile-violet'} !w-11 !h-11 !rounded-2xl`}><Trophy className="h-5 w-5" /></span>
          <div>
            <p className="text-base font-extrabold" style={{ color: 'var(--ink)' }}>{tier ? `${tier.label} level` : 'Recognition'}{reward?.provisional ? <span className="ml-2 text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>so far this period</span> : null}</p>
            <p className="text-xs" style={{ color: 'var(--ink-2)' }}>
              {next ? `${next.points_needed} more score point${next.points_needed === 1 ? '' : 's'} to reach ${next.label} (a score of ${next.min_score}).` : tier ? 'The highest level. Well done.' : 'Your medal, badges and thanks for this period.'}
            </p>
          </div>
        </div>
        {viewingOther && rec?.can_give && (
          <button type="button" onClick={() => setOpen((v) => !v)} className="btn-neu !py-1.5 !text-xs gap-1.5"><Heart className="h-3.5 w-3.5" /> {rec.giver_is_leader ? 'Appreciate' : 'Say thanks'}</button>
        )}
      </div>
      )}

      {open && (
        <div className="space-y-2 rounded-2xl p-3" style={{ background: 'var(--surface-2)' }}>
          {(rec?.recent_tasks.length ?? 0) > 0 && (
            <NeuSelect value={taskId} onChange={setTaskId} style={{ width: '100%' }} options={[{ value: '', label: 'For their work in general' }, ...rec!.recent_tasks.map((t) => ({ value: t.id, label: `For finishing: ${t.title}` }))]} />
          )}
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} maxLength={300} className="neu-input w-full text-sm" placeholder={rec?.giver_is_leader ? 'What are you appreciating? Everyone in the team sees the count on the scorecard.' : 'What are you thanking them for?'} />
          <div className="flex justify-end gap-2">
            <button type="button" className="text-xs font-semibold" style={{ color: 'var(--ink-3)' }} onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" disabled={give.isPending || message.trim().length < 3} onClick={() => give.mutate()} className="btn-primary !text-xs !py-1.5 gap-1.5 disabled:opacity-50"><Send className="h-3 w-3" /> {rec?.giver_is_leader ? 'Send appreciation' : 'Send thanks'}</button>
          </div>
        </div>
      )}

      {(() => {
        const extra = (data.marks?.task_items ?? []).flatMap((i) => (i.adjustments ?? []).filter((a) => a.kind === 'weekend'));
        if (extra.length === 0) return null;
        const total = extra.reduce((a, x) => a + (Number.isFinite(x.marks) ? x.marks : 0), 0);
        return (
          <p className="rounded-2xl px-3.5 py-2.5 text-sm tone-violet" style={{ background: 'var(--tone-soft)' }}>
            <strong>Thank you for working outside working hours</strong> (+{total.toFixed(1)}).
          </p>
        );
      })()}

      {rec && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {(data.marks?.task_items ?? []).some((i) => (i.adjustments ?? []).some((a) => a.kind === 'weekend')) && (
              <span title="Extra marks for work outside working hours" className="chip chip-violet"><Moon className="h-3.5 w-3.5" /> Worked outside hours</span>
            )}
            {rec.badges.map((b) => (
              <span key={b.key} title={b.detail} className="chip chip-green"><Medal className="h-3.5 w-3.5" /> {b.label}</span>
            ))}
            {rec.badges.length === 0 && !(data.marks?.task_items ?? []).some((i) => (i.adjustments ?? []).some((a) => a.kind === 'weekend')) && <span className="text-xs" style={{ color: 'var(--ink-3)' }}>No badges yet this period.</span>}
          </div>
          {rec.kudos.length > 0 && (
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}><Sparkles className="h-3 w-3" /> Thanks from the team ({rec.kudos_total})</p>
              <ul className="space-y-1.5">
                {rec.kudos.slice(0, 5).map((k) => (
                  <li key={k.id} className="rounded-xl px-3 py-2 text-sm" style={{ background: 'var(--surface-2)', color: 'var(--ink)' }}>
                    {k.by_manager && <span className="mr-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 align-middle text-[10px] font-extrabold uppercase tracking-wide" style={{ background: 'color-mix(in srgb, #175fd4 18%, var(--surface))', color: 'var(--t-blue)' }}><Star className="h-3 w-3" /> Manager</span>}
                    &ldquo;{k.message}&rdquo; <span className="text-xs" style={{ color: 'var(--ink-3)' }}>· <FirstName name={k.from} />{k.task_title ? `, for "${k.task_title}"` : ''}, {new Date(k.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
