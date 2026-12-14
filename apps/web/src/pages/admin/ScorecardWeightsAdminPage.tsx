import { useEffect, useState } from 'react';
import {
  DEFAULT_SCORECARD_SETTINGS,
  DEFAULT_SCORECARD_STYLES,
  DEFAULT_SCORECARD_WEIGHTS,
  DEFAULT_VARIABLE_SCORING,
  SCORECARD_STYLE_LABELS,
  defaultStyleForDepartment,
  type ScorecardSettings,
  type ScorecardStyle,
  type ScorecardStyleKey,
} from '@taskapp/shared-types';
import { NeuSelect } from '../../components/NeuSelect';
import { useDepartments, useScorecardConfig, useUpdateScorecardConfig } from '../../features/tasks/hooks';
import { ContentLoader } from '../../components/ui/ContentLoader';

const KEYS: ScorecardStyleKey[] = ['tech', 'presales', 'calls', 'support'];

type Rules = Pick<ScorecardSettings, 'over_budget_tolerance_pct' | 'rework_grace_minutes' | 'on_time_bonus_pct' | 'late_credit_pct' | 'overdue_penalty_pct' | 'over_budget_credit_pct' | 'rework_credit_pct' | 'daily_share_pct' | 'group_task_pct' | 'underuse_deduction_pct' | 'subtask_bonus_pct' | 'subtask_bonus_cap_pct' | 'score_floor_marks' | 'early_finish_pay_pct' | 'target_utilization_pct' | 'outside_hours_bonus_pct'>;

const RULES: { key: keyof Rules; label: string; hint: string; unit: string; step: number }[] = [
  { key: 'outside_hours_bonus_pct', label: 'Bonus for weekend, holiday and outside office hours work', hint: 'Added on top of the normal marks for that work.', unit: '%', step: 5 },
  { key: 'daily_share_pct', label: 'Marks earned day by day', hint: 'Share earned day by day. The rest on finishing.', unit: '%', step: 5 },
  { key: 'subtask_bonus_pct', label: 'Share of a main task earned while its subtasks are worked', hint: 'Share the main task keeps while subtasks are worked.', unit: '%', step: 1 },
  { key: 'group_task_pct', label: 'What each person earns on a group project', hint: 'Share of a day\'s marks while two or more are on it.', unit: '%', step: 5 },
  { key: 'underuse_deduction_pct', label: 'Small deduction for asking for much more time than was used', hint: 'Taken off when far more time was asked than used.', unit: '%', step: 1 },
  { key: 'late_credit_pct', label: 'Credit for finishing late', hint: 'Share of finishing marks kept when late.', unit: '%', step: 5 },
  { key: 'overdue_penalty_pct', label: 'Marks taken off for overdue work', hint: 'The only thing that takes marks away.', unit: '%', step: 5 },
  { key: 'over_budget_credit_pct', label: 'Credit when over the time budget', hint: 'Share kept when an hours task runs over.', unit: '%', step: 5 },
  { key: 'over_budget_tolerance_pct', label: 'Time allowance over the estimate', hint: 'How far over the plan counts as too much.', unit: '%', step: 5 },
  { key: 'rework_credit_pct', label: 'Credit when a task was reopened', hint: 'Share kept when a task is reopened.', unit: '%', step: 5 },
  { key: 'target_utilization_pct', label: 'What a fully busy person earns (the reference)', hint: 'For teams scored by working days.', unit: '%', step: 5 },
  { key: 'score_floor_marks', label: 'Least marks a full score can need (teams scored per task)', hint: 'The lowest a full score can be.', unit: 'marks', step: 5 },
  { key: 'rework_grace_minutes', label: 'Undo window after finishing', hint: 'Reopening within this time is not rework.', unit: 'min', step: 5 },
];

/**
 * Admin scoring rules. Scoring is by marks with no quotas: each call and each finished task earns marks, and the rules
 * below say how many, and how quality adjusts them. Different departments can be scored in different styles.
 */
export function ScorecardWeightsAdminPage() {
  const { data: config, isLoading } = useScorecardConfig();
  const { data: departments } = useDepartments();
  const updateConfig = useUpdateScorecardConfig();
  const [styles, setStyles] = useState<Record<ScorecardStyleKey, ScorecardStyle> | null>(null);
  const [rules, setRules] = useState<Rules | null>(null);
  const [deptStyles, setDeptStyles] = useState<Record<string, ScorecardStyleKey>>({});
  const [extra, setExtra] = useState<Pick<ScorecardSettings, 'priority_bonus_pct' | 'priority_overdue_multiplier' | 'variable_scoring'> | null>(null);
  const [active, setActive] = useState<ScorecardStyleKey>('tech');

  useEffect(() => {
    if (!config) return;
    const st = { ...DEFAULT_SCORECARD_SETTINGS, ...(config.settings ?? {}) } as ScorecardSettings;
    setStyles({
      tech: { ...DEFAULT_SCORECARD_STYLES.tech, ...(st.styles?.tech ?? {}) },
      presales: { ...DEFAULT_SCORECARD_STYLES.presales, ...(st.styles?.presales ?? {}) },
      calls: { ...DEFAULT_SCORECARD_STYLES.calls, ...(st.styles?.calls ?? {}) },
      support: { ...DEFAULT_SCORECARD_STYLES.support, ...(st.styles?.support ?? {}) },
    });
    setRules({
      over_budget_tolerance_pct: st.over_budget_tolerance_pct,
      rework_grace_minutes: st.rework_grace_minutes,
      on_time_bonus_pct: st.on_time_bonus_pct,
      late_credit_pct: st.late_credit_pct,
      overdue_penalty_pct: st.overdue_penalty_pct ?? DEFAULT_SCORECARD_SETTINGS.overdue_penalty_pct,
      over_budget_credit_pct: st.over_budget_credit_pct,
      rework_credit_pct: st.rework_credit_pct,
      daily_share_pct: st.daily_share_pct,
      group_task_pct: st.group_task_pct ?? DEFAULT_SCORECARD_SETTINGS.group_task_pct,
      underuse_deduction_pct: st.underuse_deduction_pct ?? DEFAULT_SCORECARD_SETTINGS.underuse_deduction_pct,
      subtask_bonus_pct: st.subtask_bonus_pct ?? DEFAULT_SCORECARD_SETTINGS.subtask_bonus_pct,
      subtask_bonus_cap_pct: st.subtask_bonus_cap_pct ?? DEFAULT_SCORECARD_SETTINGS.subtask_bonus_cap_pct,
      score_floor_marks: st.score_floor_marks,
      early_finish_pay_pct: st.early_finish_pay_pct ?? DEFAULT_SCORECARD_SETTINGS.early_finish_pay_pct,
      outside_hours_bonus_pct: st.outside_hours_bonus_pct ?? DEFAULT_SCORECARD_SETTINGS.outside_hours_bonus_pct,
      target_utilization_pct: st.target_utilization_pct,
    });
    setDeptStyles(st.department_styles ?? {});
    setExtra({ variable_scoring: { ...DEFAULT_VARIABLE_SCORING, ...(st.variable_scoring ?? {}) }, priority_bonus_pct: st.priority_bonus_pct ?? DEFAULT_SCORECARD_SETTINGS.priority_bonus_pct, priority_overdue_multiplier: st.priority_overdue_multiplier ?? DEFAULT_SCORECARD_SETTINGS.priority_overdue_multiplier });
  }, [config]);

  if (isLoading || !styles || !rules || !extra) return <ContentLoader />;

  const style = styles[active];
  const patch = (p: Partial<ScorecardStyle>) => setStyles((s) => (s ? { ...s, [active]: { ...s[active], ...p } } : s));
  const num = (v: string) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);

  async function save() {
    if (!styles || !rules || !extra) return;
    await updateConfig.mutateAsync({
      weights: config?.weights ?? DEFAULT_SCORECARD_WEIGHTS, // no longer used for scoring; kept so older data stays valid
      settings: { ...rules, ...extra, subtask_marks: DEFAULT_SCORECARD_SETTINGS.subtask_marks, styles, department_styles: deptStyles },
    });
  }

  return (
    <div className="space-y-4">
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
        How scores are worked out for each kind of team.
      </p>

      <NeuSelect className="w-full md:hidden" value={active} onChange={(v) => setActive(v as typeof active)} options={KEYS.map((k) => ({ value: k, label: SCORECARD_STYLE_LABELS[k].label }))} />
      <div className="flex flex-wrap gap-2 max-md:hidden">
        {KEYS.map((k) => (
          <button key={k} type="button" onClick={() => setActive(k)} className={`pill !py-1.5 !px-4 !text-sm ${active === k ? 'active' : ''}`}>{SCORECARD_STYLE_LABELS[k].label}</button>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2 items-start">
      <div className="space-y-4 min-w-0">
      <div className="neu-card !p-4 space-y-3">
        <p className="text-xs" style={{ color: 'var(--text-faint)' }}>{SCORECARD_STYLE_LABELS[active].hint}</p>
        {typeof style.task_share_pct === 'number' && typeof style.call_bonus_pct !== 'number' && (
          <label className="flex items-center justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Weight of tasks for the team</span>
              <span className="block text-xs" style={{ color: 'var(--text-faint)' }}>The rest ({100 - style.task_share_pct}%) is calls.</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <input type="number" step="5" min="1" max="99" value={style.task_share_pct} onChange={(e) => patch({ task_share_pct: Math.min(99, Math.max(1, num(e.target.value))) })} className="neu-input !w-24 text-right" />
              <span className="text-xs w-16" style={{ color: 'var(--text-muted)' }}>% tasks</span>
            </span>
          </label>
        )}
        {typeof style.call_bonus_pct === 'number' && (
          <label className="flex items-center justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Calls can recover up to</span>
              <span className="block text-xs" style={{ color: 'var(--text-faint)' }}>Share of the points still missing from 100.</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <input type="number" step="1" min="0" max="50" value={style.call_bonus_pct} onChange={(e) => patch({ call_bonus_pct: Math.min(50, num(e.target.value)) })} className="neu-input !w-24 text-right" />
              <span className="text-xs w-16" style={{ color: 'var(--text-muted)' }}>%</span>
            </span>
          </label>
        )}
        <label className="flex items-center justify-between gap-4">
          <span className="min-w-0">
            <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Marks for a typical call</span>
            <span className="block text-xs" style={{ color: 'var(--text-faint)' }}>Paid for the length of the call.</span>
          </span>
          <span className="flex items-center gap-2 shrink-0">
            <input type="number" step="0.5" min="0" value={style.call_points} onChange={(e) => patch({ call_points: num(e.target.value) })} className="neu-input !w-24 text-right" />
            <span className="text-xs w-16" style={{ color: 'var(--text-muted)' }}>marks</span>
          </span>
        </label>
        <label className="flex items-center justify-between gap-4">
          <span className="min-w-0">
            <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Tasks are counted by</span>
            <span className="block text-xs" style={{ color: 'var(--text-faint)' }}>Days suit long work. Tasks suit tickets.</span>
          </span>
          <div className="w-52 shrink-0">
            <NeuSelect value={style.task_basis} onChange={(v) => patch({ task_basis: v as 'days' | 'tasks' })} options={[{ value: 'days', label: 'Working days of work' }, { value: 'tasks', label: 'Each task / ticket the same' }]} compact style={{ width: '100%' }} />
          </div>
        </label>
        <label className="flex items-center justify-between gap-4">
          <span className="min-w-0">
            <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{style.task_basis === 'days' ? 'Marks for each working day of work' : 'Marks for each finished task'}</span>
            <span className="block text-xs" style={{ color: 'var(--text-faint)' }}>{style.task_basis === 'days' ? 'An hours task counts as its hours over 8.' : 'Every finished task or ticket earns this, whatever its size or priority.'}</span>
          </span>
          <span className="flex items-center gap-2 shrink-0">
            <input type="number" step="0.5" min="0" value={style.task_points} onChange={(e) => patch({ task_points: num(e.target.value) })} className="neu-input !w-24 text-right" />
            <span className="text-xs w-16" style={{ color: 'var(--text-muted)' }}>marks</span>
          </span>
        </label>
      </div>
      <div className="neu-card !p-4 space-y-3">
        <div>
          <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Which style each department uses</p>
          <p className="text-xs" style={{ color: 'var(--text-faint)' }}>Only GCP-Tech and Pre-sales have rules so far. Until you choose one, any other department just logs tasks and is not scored.</p>
        </div>
        <ul className="space-y-2">
          {(departments ?? []).map((d: any) => {
            const automatic = defaultStyleForDepartment(d.name);
            return (
              <li key={d.id} className="flex flex-col items-stretch gap-1 md:flex-row md:items-center md:justify-between md:gap-3">
                <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{d.name}</span>
                <div className="w-full md:w-[22rem] md:max-w-[65%] md:shrink-0">
                  <NeuSelect
                    value={deptStyles[d.id] ?? ''}
                    onChange={(v) => setDeptStyles((p) => { const n = { ...p }; if (v) n[d.id] = v as ScorecardStyleKey; else delete n[d.id]; return n; })}
                    options={[{ value: '', label: automatic === 'none' ? 'Automatic: no scoring rules yet' : `Automatic: ${SCORECARD_STYLE_LABELS[automatic].label}` }, ...KEYS.map((k) => ({ value: k, label: SCORECARD_STYLE_LABELS[k].label }))]}
                    compact
                    style={{ width: '100%' }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="neu-card !p-4 space-y-3">
        <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Quality rules for every department</p>
        {RULES.map((r) => (
          <label key={r.key} className="flex items-center justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{r.label}</span>
              <span className="block text-xs" style={{ color: 'var(--text-faint)' }}>{r.hint}</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <input type="number" step={r.step} min="0" value={rules[r.key]} onChange={(e) => setRules({ ...rules, [r.key]: num(e.target.value) })} className="neu-input !w-24 text-right" />
              <span className="text-xs w-12" style={{ color: 'var(--text-muted)' }}>{r.unit}</span>
            </span>
          </label>
        ))}
      </div>
      </div>
      <div className="space-y-4 min-w-0">
      <div className="neu-card !p-4 space-y-3">
        <div>
          <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Priority from a manager</p>
          <p className="text-xs" style={{ color: 'var(--text-faint)' }}>Only for a task that a manager or higher gave to somebody else.</p>
        </div>
        {(['high', 'urgent', 'critical'] as const).map((k) => (
          <label key={k} className="flex items-center justify-between gap-4">
            <span className="text-sm font-semibold capitalize" style={{ color: 'var(--text-primary)' }}>Extra marks for {k} priority</span>
            <span className="flex items-center gap-2 shrink-0">
              <input type="number" step={5} min="0" max="200" value={extra.priority_bonus_pct[k] ?? 0} onChange={(e) => setExtra({ ...extra, priority_bonus_pct: { ...extra.priority_bonus_pct, [k]: num(e.target.value) } })} className="neu-input !w-24 text-right" />
              <span className="text-xs w-12" style={{ color: 'var(--text-muted)' }}>%</span>
            </span>
          </label>
        ))}
        <label className="flex items-center justify-between gap-4">
          <span className="min-w-0"><span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Deduction when such a task is late</span><span className="block text-xs" style={{ color: 'var(--text-faint)' }}>2 means double the normal overdue deduction.</span></span>
          <span className="flex items-center gap-2 shrink-0">
            <input type="number" step={0.5} min="1" max="5" value={extra.priority_overdue_multiplier} onChange={(e) => setExtra({ ...extra, priority_overdue_multiplier: Math.min(5, Math.max(1, num(e.target.value))) })} className="neu-input !w-24 text-right" />
            <span className="text-xs w-12" style={{ color: 'var(--text-muted)' }}>times</span>
          </span>
        </label>
      </div>
      <div className="neu-card !p-4 space-y-3">
        <div>
          <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Gold, Silver and Bronze</p>
          <p className="text-xs" style={{ color: 'var(--text-faint)' }}>The top three of each department get medals.</p>
        </div>
      </div>
      <div className="neu-card !p-4 space-y-3">
        <div>
          <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>How the full score is set</p>
          <p className="text-xs" style={{ color: 'var(--text-faint)' }}>100 is the average marks of the better half of the team.</p>
        </div>
        <label className="flex items-center justify-between gap-4">
          <span className="min-w-0"><span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Score against the team</span><span className="block text-xs" style={{ color: 'var(--text-faint)' }}>Turn off to go back to a fixed full score.</span></span>
          <input type="checkbox" checked={extra.variable_scoring?.enabled ?? true} onChange={(e) => setExtra({ ...extra, variable_scoring: { ...DEFAULT_VARIABLE_SCORING, ...(extra.variable_scoring ?? {}), enabled: e.target.checked } })} className="h-5 w-5" />
        </label>
        {([['finished_task_marks', 'Marks for each finished task', 'Added for each task or subtask completed.', 'marks', 0, 10, 0.5], ['min_target_pct', 'The full score is never below', 'A share of what a fully busy person could earn in the period.', '%', 0, 100, 5]] as const).map(([k, label, hint, unit, min, max, step]) => (
          <label key={k} className="flex items-center justify-between gap-4">
            <span className="min-w-0"><span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{label}</span><span className="block text-xs" style={{ color: 'var(--text-faint)' }}>{hint}</span></span>
            <span className="flex items-center gap-2 shrink-0">
              <input type="number" step={step} min={min} max={max} value={(extra.variable_scoring ?? DEFAULT_VARIABLE_SCORING)[k]} onChange={(e) => setExtra({ ...extra, variable_scoring: { ...DEFAULT_VARIABLE_SCORING, ...(extra.variable_scoring ?? {}), [k]: Math.min(max, Math.max(min, num(e.target.value))) } })} className="neu-input !w-24 text-right" />
              <span className="text-xs w-16" style={{ color: 'var(--text-muted)' }}>{unit}</span>
            </span>
          </label>
        ))}
      </div>
      </div>
      </div>

      <div className="flex items-center gap-2">
        <button onClick={save} disabled={updateConfig.isPending} className="btn-primary">Save scoring</button>
        <button
          type="button"
          onClick={() => {
            setStyles({ ...DEFAULT_SCORECARD_STYLES });
            setRules({
              over_budget_tolerance_pct: DEFAULT_SCORECARD_SETTINGS.over_budget_tolerance_pct,
              rework_grace_minutes: DEFAULT_SCORECARD_SETTINGS.rework_grace_minutes,
              on_time_bonus_pct: DEFAULT_SCORECARD_SETTINGS.on_time_bonus_pct,
              late_credit_pct: DEFAULT_SCORECARD_SETTINGS.late_credit_pct,
              overdue_penalty_pct: DEFAULT_SCORECARD_SETTINGS.overdue_penalty_pct,
              over_budget_credit_pct: DEFAULT_SCORECARD_SETTINGS.over_budget_credit_pct,
              rework_credit_pct: DEFAULT_SCORECARD_SETTINGS.rework_credit_pct,
              daily_share_pct: DEFAULT_SCORECARD_SETTINGS.daily_share_pct,
              group_task_pct: DEFAULT_SCORECARD_SETTINGS.group_task_pct,
              underuse_deduction_pct: DEFAULT_SCORECARD_SETTINGS.underuse_deduction_pct,
              subtask_bonus_pct: DEFAULT_SCORECARD_SETTINGS.subtask_bonus_pct,
              subtask_bonus_cap_pct: DEFAULT_SCORECARD_SETTINGS.subtask_bonus_cap_pct,
              score_floor_marks: DEFAULT_SCORECARD_SETTINGS.score_floor_marks,
              early_finish_pay_pct: DEFAULT_SCORECARD_SETTINGS.early_finish_pay_pct,
              outside_hours_bonus_pct: DEFAULT_SCORECARD_SETTINGS.outside_hours_bonus_pct,
              target_utilization_pct: DEFAULT_SCORECARD_SETTINGS.target_utilization_pct,
            });
            setDeptStyles({});
            setExtra({ variable_scoring: DEFAULT_VARIABLE_SCORING, priority_bonus_pct: DEFAULT_SCORECARD_SETTINGS.priority_bonus_pct, priority_overdue_multiplier: DEFAULT_SCORECARD_SETTINGS.priority_overdue_multiplier });
          }}
          className="btn-neu"
        >
          Reset to defaults
        </button>
      </div>
    </div>
  );
}
