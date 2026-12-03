import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Heart, Info, Send, X } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { NeuSelect } from '../../components/NeuSelect';
import { Portal } from '../../components/ui/Portal';

/** What every badge means, in plain words. Shown on the Scorecard page so nobody has to guess. */
export const BADGE_GUIDE: { name: string; meaning: string }[] = [
  { name: 'Clean month', meaning: '3 or more finished, none late.' },
  { name: 'Worked outside hours', meaning: 'Counted work outside working hours.' },
];

/** The meaning of each badge, opened from a small link so the page stays clean. */
export function BadgeGuide() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline" style={{ color: 'var(--brand)' }}>
        <Info className="h-3.5 w-3.5" /> {open ? 'Hide' : 'What do the badges mean?'}
      </button>
      {open && (
        <dl className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {BADGE_GUIDE.map((b) => (
            <div key={b.name}>
              <dt className="text-xs font-extrabold" style={{ color: 'var(--text-primary)' }}>{b.name}</dt>
              <dd className="text-xs" style={{ color: 'var(--text-muted)' }}>{b.meaning}</dd>
            </div>
          ))}
          <p className="text-[11px] sm:col-span-2" style={{ color: 'var(--text-faint)' }}>Badges never change marks.</p>
        </dl>
      )}
    </div>
  );
}

/** Anyone can thank a colleague: pick the person, say what they did well. They are told, and it shows on the leaderboard. */
export function AppreciateDialog({ people, presetId, onClose }: { people: { id: string; name: string }[]; presetId?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [to, setTo] = useState(presetId ?? '');
  const [message, setMessage] = useState('');
  const give = useMutation({
    mutationFn: () => apiClient.recognition.give(to, message.trim()),
    onSuccess: () => {
      toast.success('Thanks sent');
      qc.invalidateQueries({ queryKey: ['recognition'] });
      qc.invalidateQueries({ queryKey: ['scorecards'] });
      qc.invalidateQueries({ queryKey: ['leaderboard'] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not send it'),
  });
  return (
    <Portal><div className="fixed inset-0 z-[9000] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} role="dialog" aria-modal="true">
      <div className="w-full max-w-md space-y-3 rounded-2xl p-5 shadow-2xl animate-pop-in" style={{ background: 'var(--neu-bg)', border: '1px solid var(--line)' }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-base font-extrabold" style={{ color: 'var(--text-primary)' }}><Heart className="h-4 w-4" style={{ color: 'var(--t-blue)' }} /> Appreciate a teammate</p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>They are told. Five a day at most.</p>
          </div>
          <button type="button" onClick={onClose} className="nav-icon-btn !h-7 !w-7" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <NeuSelect value={to} onChange={setTo} options={people.map((p) => ({ value: p.id, label: p.name }))} placeholder="Who are you thanking?" style={{ width: '100%' }} />
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={300} className="neu-input w-full text-sm" placeholder="What did they do well?" />
        <div className="flex justify-end gap-2">
          <button type="button" className="text-xs font-semibold" style={{ color: 'var(--text-faint)' }} onClick={onClose}>Cancel</button>
          <button type="button" disabled={!to || message.trim().length < 3 || give.isPending} onClick={() => give.mutate()} className="btn-primary !py-1.5 !text-xs gap-1.5 disabled:opacity-50"><Send className="h-3 w-3" /> Send thanks</button>
        </div>
      </div>
    </div></Portal>
  );
}
