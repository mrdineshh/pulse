import { useEffect, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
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

  const row = (label: string, hint: string, control: ReactNode, unit = '') => (
    <label key={label} className="rule">
      <span><b>{label}</b><span className="small muted">{hint}</span></span>
      <span className="rule-v">{control}<small className="muted">{unit}</small></span>
    </label>
  );
  const box = (value: number, onChange: (v: number) => void, min = 0, max?: number, step = 1) => (
    <input type="number" className="field" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Math.max(min, max === undefined ? num(e.target.value) : Math.min(max, num(e.target.value))))} />
  );
  const card = (title: string, hint: string, children?: ReactNode) => (
    <section className="card">
      <header><h2 className="row">{title}</h2></header>
      {hint && <p className="small muted">{hint}</p>}
      {children}
    </section>
  );
  const vs = extra.variable_scoring ?? DEFAULT_VARIABLE_SCORING;
  const setVs = (p: Partial<typeof vs>) => setExtra({ ...extra, variable_scoring: { ...DEFAULT_VARIABLE_SCORING, ...vs, ...p } });
  const days = style.task_basis === 'days';

  return (
    <div className="stack">
      <p className="small muted">How scores are worked out for each kind of team.</p>
      <div className="seg" role="group" aria-label="Style">
        {KEYS.map((k) => <button key={k} type="button" aria-pressed={active === k} onClick={() => setActive(k)}>{SCORECARD_STYLE_LABELS[k].label}</button>)}
      </div>

      <div className="rules">
        <div className="stack">
          {card(SCORECARD_STYLE_LABELS[active].label, SCORECARD_STYLE_LABELS[active].hint, <>
            {typeof style.task_share_pct === 'number' && typeof style.call_bonus_pct !== 'number' && row('Weight of tasks for the team', `The rest (${100 - style.task_share_pct}%) is calls.`, box(style.task_share_pct, (v) => patch({ task_share_pct: v }), 1, 99, 5), '% tasks')}
            {typeof style.call_bonus_pct === 'number' && row('Calls can recover up to', 'Share of the points still missing from 100.', box(style.call_bonus_pct, (v) => patch({ call_bonus_pct: v }), 0, 50), '%')}
            {row('Marks for a typical call', 'Paid for the length of the call.', box(style.call_points, (v) => patch({ call_points: v }), 0, undefined, 0.5), 'marks')}
            {row('Tasks are counted by', 'Days suit long work. Tasks suit tickets.', (
              <select className="field" value={style.task_basis} onChange={(e) => patch({ task_basis: e.target.value as 'days' | 'tasks' })}>
                <option value="days">Working days of work</option>
                <option value="tasks">Each task / ticket the same</option>
              </select>
            ))}
            {row(days ? 'Marks for each working day of work' : 'Marks for each finished task', days ? 'An hours task counts as its hours over 8.' : 'Every finished task or ticket earns this, whatever its size or priority.', box(style.task_points, (v) => patch({ task_points: v }), 0, undefined, 0.5), 'marks')}
          </>)}
          {card('Quality rules for every department', '', RULES.map((r) => row(r.label, r.hint, box(rules[r.key], (v) => setRules({ ...rules, [r.key]: v }), 0, undefined, r.step), r.unit)))}
        </div>
        <div className="stack">
          {card('Priority from a manager', 'Only for a task that a manager or higher gave to somebody else.', <>
            {(['high', 'urgent', 'critical'] as const).map((k) => row(`Extra marks for ${k} priority`, '', box(extra.priority_bonus_pct[k] ?? 0, (v) => setExtra({ ...extra, priority_bonus_pct: { ...extra.priority_bonus_pct, [k]: v } }), 0, 200, 5), '%'))}
            {row('Deduction when such a task is late', '2 means double the normal overdue deduction.', box(extra.priority_overdue_multiplier, (v) => setExtra({ ...extra, priority_overdue_multiplier: v }), 1, 5, 0.5), 'times')}
          </>)}
          {card('Gold, Silver and Bronze', 'The top three of each department get medals.')}
          {card('How the full score is set', '100 is the average marks of the better half of the team.', <>
            {row('Score against the team', 'Turn off to go back to a fixed full score.', <span className="check"><input type="checkbox" checked={vs.enabled ?? true} onChange={(e) => setVs({ enabled: e.target.checked })} /></span>)}
            {row('Marks for each finished task', 'Added for each task or subtask completed.', box(vs.finished_task_marks, (v) => setVs({ finished_task_marks: v }), 0, 10, 0.5), 'marks')}
            {row('The full score is never below', 'A share of what a fully busy person could earn in the period.', box(vs.min_target_pct, (v) => setVs({ min_target_pct: v }), 0, 100, 5), '%')}
          </>)}
          {card('Which style each department uses', 'Only GCP-Tech and Pre-sales have rules so far. Until you choose one, any other department just logs tasks and is not scored.', (departments ?? []).map((d: any) => {
            const automatic = defaultStyleForDepartment(d.name);
            return row(d.name, '', (
              <select className="field" value={deptStyles[d.id] ?? ''} onChange={(e) => { const v = e.target.value; setDeptStyles((p) => { const n = { ...p }; if (v) n[d.id] = v as ScorecardStyleKey; else delete n[d.id]; return n; }); }}>
                <option value="">{automatic === 'none' ? 'Automatic: no scoring rules yet' : `Automatic: ${SCORECARD_STYLE_LABELS[automatic].label}`}</option>
                {KEYS.map((k) => <option key={k} value={k}>{SCORECARD_STYLE_LABELS[k].label}</option>)}
              </select>
            ));
          }))}
        </div>
      </div>

      <div className="row">
        <button type="button" onClick={save} disabled={updateConfig.isPending} className="btn primary"><Check className="i w-4 h-4" />Save scoring</button>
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
          className="btn"
        >
          Reset to defaults
        </button>
      </div>
    </div>
  );
}
