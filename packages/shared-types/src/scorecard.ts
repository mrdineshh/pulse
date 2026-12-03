import { z } from 'zod';
import type { ISODateString } from './common';

/**
 * Employee scorecard (docs/10-OPEN-DECISIONS.md §J) — six confirmed sub-metrics, each
 * normalized to a 0-100 sub-score so they can be meaningfully blended into one overall
 * score for the leaderboard while still being shown separately for transparency. Computed
 * live for an arbitrary [start, end] range — NOT served from ReportAggregateCache, which is
 * a fixed-daily-snapshot system unsuited to custom ranges.
 */
export const scorecardMetricKeys = [
  'on_time_rate',
  'estimate_accuracy',
  'volume',
  'overdue',
  'over_budget',
  'rework',
  'calls',
] as const;
export type ScorecardMetricKey = (typeof scorecardMetricKeys)[number];

/**
 * Admin-tunable weights (must sum to 1) — defaults chosen as a reasonable starting point,
 * not hardcoded logic: quality/reliability (on-time, estimate accuracy) weighted slightly
 * above throughput (volume), overdue/over-budget/rework treated as smaller penalty signals
 * since they overlap in spirit with on-time/estimate-accuracy but catch distinct failure
 * modes (a task can be on-time yet over-budget, or accurately estimated yet reworked).
 */
export const DEFAULT_SCORECARD_WEIGHTS: Record<ScorecardMetricKey, number> = {
  on_time_rate: 0.25,
  estimate_accuracy: 0.1,
  volume: 0.3,
  overdue: 0.15,
  over_budget: 0.05,
  rework: 0.05,
  calls: 0.1,
};

/**
 * Marks-based scoring. Nobody has a quota: every call and every finished task earns marks, and a person's score is
 * simply the marks they have earned in the period. Quality adjusts what each task earns (on time, late, over budget)
 * and unfinished late work costs marks. Nothing is capped, so doing more always scores more.
 */
export type ScorecardStyleKey = 'projects' | 'tech' | 'calls' | 'presales' | 'support';

export interface ScorecardStyle {
  /** 'days': a task earns marks per working day of work (an hours-per-day task counts as its planned hours over a 6-hour day, at least a quarter day). 'tasks': every finished task earns the same, whatever its size. */
  task_basis: 'days' | 'tasks';
  /** Marks for each finished task (or for each working day of work, when the basis is days). */
  task_points: number;
  /** When set, the score is split: this share (percent) comes from tasks and the rest from calls, each compared with the best in the department. When unset, calls and tasks simply add up as marks. */
  task_share_pct?: number;
  /** Marks for each call logged with its details. */
  call_points: number;
  /**
   * When set, calls are a bonus on top of the task score: at most this percentage of the points still missing from 100, and only in
   * proportion to how many calls the department normally logs. It lifts people who did less task work, but never beats real task work.
   */
  call_bonus_pct?: number;
}

/** How the team score is set (see the scoring rules). */
export interface VariableScoringSettings {
  enabled: boolean;
  /** Full marks are never below this share of what a fully busy person could earn in the period (so a quiet month does not give out easy 100s). */
  min_target_pct: number;
  /** Marks added for each task or subtask finished in the period, on top of what its days and finishing earn. */
  finished_task_marks: number;
}

export const DEFAULT_VARIABLE_SCORING: VariableScoringSettings = { enabled: true, min_target_pct: 25, finished_task_marks: 1 };

export const SCORECARD_STYLE_LABELS: Record<ScorecardStyleKey, { label: string; hint: string }> = {
  projects: { label: 'Projects', hint: 'Teams that build things, such as Development. Tasks earn marks by the working days of work.' },
  tech: { label: 'Tech (tasks + calls)', hint: 'GCP-Tech. Task marks lead; calls recover a small share of the points still missing.' },
  presales: { label: 'Pre-sales (tasks = calls)', hint: 'GCP-Pre-sales. Tasks and calls weigh the same for the team.' },
  calls: { label: 'Calls-led', hint: 'Sales and Pre-sales. Calls earn the most; finished tasks earn a smaller backup amount.' },
  support: { label: 'Tickets-led', hint: 'Customer Support. Every issue resolved earns the same marks.' },
};

export const DEFAULT_SCORECARD_STYLES: Record<ScorecardStyleKey, ScorecardStyle> = {
  projects: { task_basis: 'days', task_points: 5, call_points: 3 },
  tech: { task_basis: 'days', task_points: 5, call_points: 5, call_bonus_pct: 10 },
  presales: { task_basis: 'days', task_points: 5, call_points: 5, task_share_pct: 50 },
  calls: { task_basis: 'tasks', task_points: 4, call_points: 10 },
  support: { task_basis: 'tasks', task_points: 5, call_points: 3 },
};

/** The style a department uses when the admin has not chosen one: picked from its name. */
export function defaultStyleForDepartment(name: string): ScorecardStyleKey {
  if (/pre-?sales/i.test(name)) return 'presales';
  if (/gcp-?tech|development|engineering/i.test(name)) return 'tech';
  if (/sales|business development/i.test(name)) return 'calls';
  if (/support|service desk|help ?desk|customer care/i.test(name)) return 'support';
  return 'projects';
}

/** Other admin-tunable scoring rules. */
export interface ScorecardSettings {
  /** A task only counts as over budget once its logged time goes this many percent past its estimate. */
  over_budget_tolerance_pct: number;
  /** Reopening a finished task within this many minutes is treated as a mis-click, not rework. */
  rework_grace_minutes: number;
  /** Extra marks (as a percentage of the task's marks) for finishing by the due date. */
  on_time_bonus_pct: number;
  /** Share of a task's marks still earned when it is finished after its due date. */
  late_credit_pct: number;
  /** Share of a task's marks still earned when an hours-per-day task went over its time budget. */
  over_budget_credit_pct: number;
  /** Share of a task's marks still earned when the task had to be reopened after it was finished. */
  rework_credit_pct: number;
  /** Marks taken off for a task or subtask that ran past its due date, as a percentage of what that task is worth (the only thing that ever takes marks away). */
  overdue_penalty_pct: number;
  /** Share of a task's marks earned day by day while its work is on (each working day between its start and due date); the rest is earned when it is finished. */
  daily_share_pct: number;
  /** What each person on a group task earns, as a percentage of the same task given to one person (75 means 7.5 marks where one person would earn 10). */
  group_task_pct: number;
  /** Small deduction (percent of the finishing marks) when a task asked for a lot more time than it used. */
  underuse_deduction_pct: number;
  /** Kept for old saved settings; no longer used. */
  subtask_marks: number;
  /** What a finished subtask adds, as a percentage of the main task's full marks (10 means a task worth 10 marks gets 1 mark per finished subtask). */
  subtask_bonus_pct: number;
  /** The most all the finished subtasks of one main task can add together, as a percentage of the main task's full marks (50 means at most 50%). */
  subtask_bonus_cap_pct: number;
  /** Marks the best person in a department needs for 100 to be shown, so a quiet period does not hand 100 to someone who earned little. */
  score_floor_marks: number;
  /** When a task is finished before its planned days are used up, this share of the unused days is paid (100 means in full; only when real work was recorded). */
  early_finish_pay_pct: number;
  /** What counts as a full score for a working-days department: this share of what a fully busy person could earn in the period. */
  target_utilization_pct: number;
  /**
   * Extra marks (a percentage of the task's marks) for a task that a manager or higher gave to someone with this priority, by priority key
   * (lower case). A task people create or take for themselves never gets this, whatever its priority.
   */
  priority_bonus_pct: Record<string, number>;
  /** For those tasks, the deduction when they run late is this many times the normal one (2 means double). */
  priority_overdue_multiplier: number;
  /**
   * Weekend, holiday and outside-office-hours work: besides the normal marks for the hours (or the call), this much more of them is added
   * as a bonus. The bonus never raises the target colleagues are compared with.
   */
  outside_hours_bonus_pct: number;
  /** The variable scoring model: the yardstick follows what the department really does this period. */
  variable_scoring?: VariableScoringSettings;
  /** Reward levels, by the score out of 100 for the period (everyone can reach them: they are not a ranking). */
  /** Marks for each style. Missing styles use the defaults. */
  styles?: Partial<Record<ScorecardStyleKey, ScorecardStyle>>;
  /** Which style each department is scored with, by department id. Unlisted departments are picked by name. */
  department_styles?: Record<string, ScorecardStyleKey>;
}

export const DEFAULT_SCORECARD_SETTINGS: ScorecardSettings = {
  over_budget_tolerance_pct: 25,
  rework_grace_minutes: 60,
  on_time_bonus_pct: 0,
  late_credit_pct: 100,
  over_budget_credit_pct: 85,
  rework_credit_pct: 80,
  overdue_penalty_pct: 5,
  daily_share_pct: 85,
  group_task_pct: 75,
  underuse_deduction_pct: 5,
  subtask_marks: 1,
  subtask_bonus_pct: 10,
  subtask_bonus_cap_pct: 50,
  score_floor_marks: 25,
  early_finish_pay_pct: 0,
  target_utilization_pct: 70,
  priority_bonus_pct: { high: 20, urgent: 30, critical: 30 },
  priority_overdue_multiplier: 2,
  outside_hours_bonus_pct: 10,
};

export const scorecardSettingsSchema = z.object({
  over_budget_tolerance_pct: z.number().min(0).max(300),
  rework_grace_minutes: z.number().min(0).max(10080),
  on_time_bonus_pct: z.number().min(0).max(100).default(0),
  late_credit_pct: z.number().min(0).max(100).default(100),
  over_budget_credit_pct: z.number().min(0).max(100).default(85),
  rework_credit_pct: z.number().min(0).max(100).default(80),
  overdue_penalty_pct: z.number().min(0).max(100).default(5),
  daily_share_pct: z.number().min(0).max(100).default(85),
  group_task_pct: z.number().min(10).max(100).default(75),
  underuse_deduction_pct: z.number().min(0).max(50).default(5),
  subtask_marks: z.number().min(0).max(100).default(1),
  subtask_bonus_pct: z.number().min(0).max(100).default(10),
  subtask_bonus_cap_pct: z.number().min(0).max(100).default(50),
  score_floor_marks: z.number().min(1).max(10000).default(25),
  early_finish_pay_pct: z.number().min(0).max(100).default(0),
  target_utilization_pct: z.number().min(10).max(150).default(70),
  priority_bonus_pct: z.record(z.string(), z.number().min(0).max(200)).default({ high: 20, urgent: 30, critical: 30 }),
  priority_overdue_multiplier: z.number().min(1).max(5).default(2),
  outside_hours_bonus_pct: z.number().min(0).max(100).default(10),
  variable_scoring: z.object({ enabled: z.boolean().default(true), min_target_pct: z.number().min(0).max(100).default(25), finished_task_marks: z.number().min(0).max(10).default(1) }).optional(),
  styles: z.record(z.string(), z.any()).optional(),
  department_styles: z.record(z.string(), z.enum(['projects', 'tech', 'calls', 'presales', 'support'])).optional(),
});

export const scorecardWeightsSchema = z
  .object({
    on_time_rate: z.number().min(0).max(1),
    estimate_accuracy: z.number().min(0).max(1),
    volume: z.number().min(0).max(1),
    overdue: z.number().min(0).max(1),
    over_budget: z.number().min(0).max(1),
    rework: z.number().min(0).max(1),
    calls: z.number().min(0).max(1),
  })
  .refine((w) => Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 1) < 0.001, {
    message: 'Weights must sum to 1',
  });
export type ScorecardWeights = z.infer<typeof scorecardWeightsSchema>;

export const updateScorecardConfigSchema = z.object({
  weights: scorecardWeightsSchema,
  settings: scorecardSettingsSchema.optional(),
});
export type UpdateScorecardConfigInput = z.infer<typeof updateScorecardConfigSchema>;

export interface ScorecardConfig {
  id: string;
  weights: ScorecardWeights;
  settings: ScorecardSettings;
  updated_at: ISODateString;
}

export interface ScorecardSubScores {
  on_time_rate: number;
  estimate_accuracy: number;
  volume: number;
  overdue: number;
  over_budget: number;
  rework: number;
  /** Calls logged against the weekly target; 0 when the person has logged none. */
  calls: number;
}

/** One line of the "how was this score worked out" table. */
export interface ScorecardBreakdownRow {
  key: keyof ScorecardSubScores;
  /** The measure's own 0-100 score. */
  score: number;
  /** Its weight in the rules (0-1). */
  weight: number;
  /** False when there was nothing to judge, so the measure is left out and the others share its weight. */
  counted: boolean;
  /** Points this measure adds to the overall score. */
  points: number;
  /** What was counted, in words. */
  basis: string;
}

/** One task behind the task marks of a period. */
export interface ScorecardTaskItem {
  /** Extra marks (percent) because a manager gave this task with a high priority; 0 or missing when it does not apply. */
  priority_bonus_pct?: number;
  title: string;
  /** The main task, when this is a subtask. */
  parent_title: string | null;
  task_id?: string;
  /** The main task this is a subtask of. */
  parent_id?: string | null;
  /** main: a task that has subtasks · subtask · task: a task with no subtasks. */
  kind?: 'main' | 'subtask' | 'task';
  /** finished: done in this period · in_progress: worked in this period, not finished in it · recorded_earlier: finished now, but its work (and marks) belong to an earlier period ·
   *  waiting_approval: no marks yet, a manager has to decide · refused: a manager refused the marks · not_started: still in To Do. */
  status: 'finished' | 'not_started' | 'in_progress' | 'recorded_earlier' | 'overdue' | 'waiting_approval' | 'refused' | 'cancelled';
  /** The day it was finished (finished tasks), otherwise the last day it was worked in this period. */
  date: string | null;
  /** The day it was marked Completed, when it is. */
  finished_date?: string | null;
  /** Counted as finished in this period: the period holds the end of its work. */
  counted_finished?: boolean;
  /** The day it was created (logged) and the day it is planned to end, so the row shows all three clearly. */
  created_date?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  days_worked: number;
  /** Hours of approved overtime (outside working hours) on this task in the period, shown with the hours worked. */
  overtime_hours?: number;
  /** The hours credited to this person on this task over its whole life up to today (every month), so tasks with different dates are told apart even when this month looks the same. */
  hours_total?: number;
  from_days: number;
  from_finishing: number;
  marks: number;
  /** The small bonus for finishing a subtask, already inside from_finishing. */
  subtask_bonus?: number;
  /** Set when this finished subtask earned nothing because the month's subtask limit for its main task was already used. */
  bonus_limit_reached?: { month: string; count: number };
  /** The marks this task earned for its working days, month by month (every month it was worked, so the split is clear). */
  months?: { month: string; days: number; marks: number }[];
  /** The month the finishing marks land in. */
  finish_month?: string | null;
  /** Marks approval: why it waits, when it was asked, the exact marks a manager gave, and when the person may remind the manager. */
  marks_state?: 'pending' | 'approved' | 'rejected' | null;
  pending_reason?: 'no_work' | 'past_dates' | 'under_plan' | null;
  requested_at?: string | null;
  awarded?: number | null;
  decided_by?: string | null;
  decision_note?: string | null;
  last_reminded_at?: string | null;
  remind_at?: string | null;
  /** Why the marks are what they are, one reason per line. */
  why: string[];
  /** Every extra (+) and every deduction (-) on this task, in marks, so anybody can see exactly what added to or took from it. */
  adjustments?: { kind: 'early' | 'on_time' | 'late' | 'over_budget' | 'reopened' | 'underuse' | 'priority' | 'overdue' | 'weekend' | 'subtasks' | 'finished'; label: string; marks: number }[];
}

/** One call or finished task behind the marks. */
export interface ScorecardMarkItem {
  kind: 'call' | 'task' | 'waiting';
  title: string;
  /** How the marks were worked out, in words. */
  detail: string;
  marks: number;
  /** The call date, the day the task was finished, or the due date of a late open task (YYYY-MM-DD). */
  date?: string;
}

export interface ScorecardMarks {
  /** Marks earned: calls plus finished tasks, less the small deduction for overdue work. */
  total: number;
  /** The score out of 100: marks scaled against the best in the department. */
  score: number;
  /** The department's highest marks in the period (the mark that scales to 100, unless it is below the floor). */
  top_marks: number;
  calls: number;
  tasks: number;
  /** What the finished tasks would have earned before the on-time, late, over-budget and reopened adjustments. */
  tasks_before_quality: number;
  /** What late tasks that are still open will earn once finished. */
  /** Of the total, the weekend and outside-hours bonus. */
  bonus_marks?: number;
  waiting_marks: number;
  /** Present when the department splits its score between tasks and calls. */
  split: { tasks_pct: number; calls_pct: number; tasks_score: number; calls_score: number; top_task_marks: number; top_call_marks: number } | null;
  /** Why the task marks differ from their base: each reason, how many tasks it applied to, and the marks it added (or reduced). */
  adjustments: { key: 'on_time' | 'late' | 'over_budget' | 'reopened' | 'overdue'; count: number; marks: number }[];
  /** Marks taken off for tasks and subtasks that ran past their end date (zero or negative). The only thing that ever takes marks away. */
  penalty_marks?: number;
  stats: {
    calls: number;
    calls_pending: number;
    /** Calls that were logged outside working hours on the day they were held (each earned the extra tenth). */
    calls_outside_hours?: number;
    /** Tasks, subtasks or approved overtime days in this period that were worked outside working hours (they earn the extra tenth on what they earn; the badge follows even when that is nothing). */
    off_hours_pieces?: number;
    tasks: number;
    on_time: number;
    late: number;
    over_budget: number;
    reopened: number;
    shared: number;
    waiting: number;
    /** Tasks finished in this period whose work was all on earlier dates (recorded afterwards): their marks count in that earlier period. */
    recorded_earlier?: number;
    /** Tasks worked on in this period that are not finished (or were finished in a later period): they earn day by day. */
    in_progress?: number;
    /** Still in To Do. */
    not_started?: number;
    /** Finished tasks and finished subtasks, counted by the month their work ends. */
    finished_tasks?: number;
    finished_subtasks?: number;
  };
  /** Marks earned day by day while tasks were really being worked, and when tasks were finished (both inside the period). */
  progress_marks?: number;
  completion_marks?: number;
  /** How far into the period we are. A score early in a period is provisional: a few days of work are easily swung by one task. */
  period?: { elapsed_days: number; total_days: number; provisional: boolean };
  /** What a full score needs in this period (marks), and what the person could have earned if fully busy. */
  target_marks?: number;
  /** For a working-days team: the working days so far in the period that the full score is worked out from, and the share of them counted. */
  target_days?: number;
  target_utilization_pct?: number;
  /** How the score out of 100 was worked out: your marks against the average of the better half of the team. */
  variable?: {
    /** bonus: task marks lead and calls recover a share of what is missing. balanced: tasks and calls weigh the same for the team. merged: task and call marks add up. */
    mode: 'merged' | 'bonus' | 'balanced';
    /** balanced: how much one call mark counts against one task mark. */
    call_rate?: number;
    /** The marks that make 100 in this period (bonus marks left out). */
    full_marks: number;
    /** Your marks that are compared with it (task marks when tasks lead, otherwise all), time away already allowed for. */
    your_marks: number;
    /** More than 1 when days away (leave, or before joining) lifted your marks: full marks divided by this is what you need. */
    lift: number;
    floor_applied: boolean;
    /** How many people make up the better half. */
    better_half: number;
    /** The period is still running: full marks also count work in progress that can still be finished. */
    open_counted: boolean;
    finished_task_marks: number;
    call_full?: number;
    call_fraction: number;
    call_bonus: number;
    call_bonus_pct?: number;
  };
  /** Things a manager may want to look at (idle tasks, days with several tasks in progress, estimates far off ...). */
  flags?: { key: string; text: string }[];
  /** Every task behind the task marks: what it is, how far it got, and how many marks came from days worked and from finishing. */
  task_items?: ScorecardTaskItem[];
  /** The finished task and the call that earned the most, as worked examples. */
  example_task: ScorecardMarkItem | null;
  example_call: ScorecardMarkItem | null;
  /** The rules used, so the page can state them next to the numbers. */
  rates: {
    call_points: number;
    /** How many minutes a typical call of the department lasts (calls are paid by length against it). */
    call_reference_minutes?: number;
    task_points: number;
    task_basis: 'days' | 'tasks';
    on_time_bonus_pct: number;
    late_credit_pct: number;
    over_budget_credit_pct: number;
    rework_credit_pct: number;
    overdue_penalty_pct?: number;
    score_floor_marks: number;
    daily_share_pct?: number;
    early_finish_pay_pct?: number;
    subtask_bonus_pct?: number;
    subtask_bonus_cap_pct?: number;
  };
}

export interface Scorecard {
  user_id: string;
  marks?: ScorecardMarks;
  breakdown?: ScorecardBreakdownRow[];
  /** How this person's department is scored: projects, calls-led or tickets-led. */
  style?: ScorecardStyleKey;
  department_id: string;
  range_start: ISODateString;
  range_end: ISODateString;
  overall_score: number;
  /** Only `provisional` is used now: medals are given to the top three of a department (see LeaderboardEntry.reward_tier). */
  reward?: { tier: { key: string; label: string } | null; next: { key: string; label: string; min_score: number; points_needed: number } | null; provisional: boolean };
  sub_scores: ScorecardSubScores;
  /** Raw counts behind the sub-scores, for context alongside the normalized numbers. */
  raw: {
    completed_count: number;
    on_time_count: number;
    overdue_count: number;
    over_budget_count: number;
    reworked_count: number;
    avg_estimate_error_pct: number | null;
    /** Tasks that were actually judged in this period (finished in it, or still open and already due). 0 means "nothing to score yet". */
    assessed_count: number;
    calls_logged: number;
    calls_pending_details: number;
  };
}

/** One measure on the leadership scorecard: what it is worth, how the person did, and what it means in plain words. */
export interface LeadershipPart {
  key: 'answering' | 'reviewing' | 'team' | 'overdue' | 'activity';
  label: string;
  /** Out of how many of the 100 points this measure counts when everything is judged. */
  weight: number;
  /** 0 to 1, or null when there was nothing to judge this period (it is then left out). */
  ratio: number | null;
  /** The points earned out of the weight, or null when nothing was judged. */
  points: number | null;
  detail: string;
  meaning: string;
}

/** One manager or head of department on the leadership scorecard (they are not scored like employees). */
export interface LeadershipRow {
  user_id: string;
  full_name: string;
  role: 'Manager' | 'Head';
  departments: { id: string; name: string }[];
  /** Out of 100, or null when nothing could be judged this period. */
  score: number | null;
  judged_measures: number;
  total_measures: number;
  parts: LeadershipPart[];
  facts: { own_tasks_done: number; own_tasks_open: number; requests_arrived: number; requests_waiting: number; team_size: number };
  notes: string[];
}

export interface LeaderboardEntry {
  user_id: string;
  full_name: string;
  overall_score: number;
  rank: number;
  /** 0 when nothing could be scored for this person in the period. */
  assessed_count: number;
  /** Gold, Silver or Bronze for the top three scores of the department in the period, so the whole team can see who earned what. */
  reward_tier?: { key: string; label: string } | null;
  /** Marks earned in the period, and the thanks given for work outside working hours (shown next to the score). */
  marks?: number;
  outside_hours?: boolean;
  /** True for someone who is no longer active: the marks they earned stay, marked as deactivated. */
  deactivated?: boolean;
  /** Recognition the whole team can see: badges (on time, outside working hours, helped on shared tasks, thanked ...), the current on-time streak, and the thanks received in the period. */
  badges?: { key: string; label: string; detail: string }[];
  on_time_streak?: number;
  /** Thanks received in the period, and how many of them came from a manager, head or administrator. */
  appreciation?: number;
  leader_appreciation?: number;
}

export const scorecardRangeQuerySchema = z.object({
  start: z.string().datetime(),
  end: z.string().datetime(),
});
export type ScorecardRangeQuery = z.infer<typeof scorecardRangeQuerySchema>;
