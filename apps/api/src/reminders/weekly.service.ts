import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ScorecardsService } from '../scorecards/scorecards.service';
import { effectiveDueDate } from '../common/business-days.util';
import { getOrgHolidays } from '@taskapp/shared-types';
import { peopleOf } from '../common/team.util';

const DAY = 86_400_000;
const IST = 330 * 60_000;
const WEEKS_SHOWN = 6;

const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** The start of a calendar day in India time (what the scorecards use), as an instant. */
const startOf = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) - IST);
const endOf = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) + DAY - IST - 1);
const shortDay = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const median = (values: number[]) => {
  const v = [...values].sort((a, b) => a - b);
  if (v.length === 0) return 0;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};

export interface TipInput {
  /** This person over the last four weeks. */
  mine: { calls: number; finished: number; flags: { key: string; text: string }[]; marksThisWeek: number };
  /** The other people of the department who earned marks in the same weeks (only their numbers, never names). */
  peers: { calls: number[]; finishedSubtasks: number };
  callPoints: number;
  /** Long main tasks this person has open that are not split into subtasks. */
  longTasksWithoutSubtasks: string[];
}

/**
 * Friendly ideas for next week, drawn from how the rest of the team is working. Only this person's own numbers are shown back to them;
 * the team appears as a plain "teammates" figure, never as a ranking or a name.
 */
export function buildTips(i: TipInput): string[] {
  const tips: string[] = [];
  const callMedian = median(i.peers.calls);
  if (i.peers.calls.length >= 2 && callMedian >= 1) {
    if (i.mine.calls === 0) {
      tips.push(`Teammates logged about ${Math.round(callMedian)} customer call${Math.round(callMedian) === 1 ? '' : 's'} over the last four weeks and you logged none. Each call with its details earns ${i.callPoints} marks, so log yours on the day they happen.`);
    } else if (i.mine.calls < callMedian / 2) {
      tips.push(`Teammates logged about ${Math.round(callMedian)} calls over the last four weeks, you logged ${i.mine.calls}. Every call with its details earns ${i.callPoints} marks.`);
    }
  }
  if (i.longTasksWithoutSubtasks.length > 0) {
    const named = `"${i.longTasksWithoutSubtasks[0]}"${i.longTasksWithoutSubtasks.length > 1 ? ` and ${i.longTasksWithoutSubtasks.length - 1} more` : ''}`;
    tips.push(`${named} ${i.longTasksWithoutSubtasks.length > 1 ? 'are' : 'is'} a long task with no subtasks. Split it into subtasks with their own dates: each one is paid when it is finished, instead of waiting for the whole task.${i.peers.finishedSubtasks > 0 ? ` Teammates finished ${i.peers.finishedSubtasks} subtasks over the last four weeks.` : ''}`);
  }
  const flagTips: Record<string, string> = {
    idle: 'A task is still in To Do although its start date has passed. Move it to In Progress when you start, or change its dates: nothing is earned until work starts.',
    no_time: 'An hours-per-day task was finished with no time logged. Keep the work clock running while you work so the hours count.',
    no_evidence: 'A task was finished without ever being moved to In Progress, so no work was recorded. Move tasks to In Progress when you start them.',
    estimate: 'A finished task used less than half of its planned time. Plan a little closer to reality next time.',
  };
  for (const f of i.mine.flags) if (flagTips[f.key]) tips.push(flagTips[f.key]);
  if (i.mine.marksThisWeek <= 0 && tips.length === 0) {
    tips.push('Nothing was earned this week. Put the tasks you are working on In Progress, and log your customer calls with their details, so your work is counted.');
  }
  // A steady week has nothing to fix: say so, and what keeps it that way.
  if (tips.length === 0) tips.push('This was a steady week. Keep every task you are working on In Progress and move each one on as you go: that is what your score is built from.');
  return tips.slice(0, 4);
}

/** A sentence about how this person's own week went compared with their own previous week (never with other people). */
export function trendText(thisWeek: number, lastWeek: number): string {
  const r = (n: number) => String(Math.round(n * 10) / 10);
  if (thisWeek <= 0 && lastWeek <= 0) return 'No marks were earned this week.';
  if (lastWeek <= 0) return `You earned ${r(thisWeek)} marks this week.`;
  if (Math.abs(thisWeek - lastWeek) < 0.05) return `You earned ${r(thisWeek)} marks this week, the same as the week before.`;
  return `You earned ${r(thisWeek)} marks this week, ${thisWeek > lastWeek ? 'up' : 'down'} from ${r(lastWeek)} the week before.`;
}

/**
 * The two weekly mails:
 *  - Friday evening (6:30 to 8 PM): how the person's own week went, as a chart of their last six weeks, with ideas drawn from how teammates work;
 *  - Monday morning: a warm-up for the week ahead (what is due this week, what carried over, what is on hold or ready to start).
 */
@Injectable()
export class WeeklyService {
  private readonly logger = new Logger(WeeklyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly scorecards: ScorecardsService,
  ) {}

  private async once(kind: string, subjectKey: string, userId: string): Promise<boolean> {
    const hit = await this.prisma.reminderLog.findFirst({ where: { kind, subjectKey, userId }, select: { id: true } });
    if (hit) return false;
    await this.prisma.reminderLog.create({ data: { kind, subjectKey, userId } });
    return true;
  }

  /** Friday evening: every person's own week, as a chart, with ideas. `todayKey` is the organisation's date (a Friday). */
  async fridaySummary(todayKey: string): Promise<number> {
    const monday = addDays(todayKey, -4);
    const weeks = Array.from({ length: WEEKS_SHOWN }, (_, i) => {
      const from = addDays(monday, -7 * (WEEKS_SHOWN - 1 - i));
      return { from, start: startOf(from), end: endOf(addDays(from, 6)) };
    });
    const fourWeeks = { start: startOf(addDays(monday, -21)), end: weeks[WEEKS_SHOWN - 1].end };
    const departments = await this.prisma.department.findMany({ where: { isActive: true }, select: { id: true } });
    let sent = 0;

    for (const dept of departments) {
      const perWeek = [];
      for (const w of weeks) perWeek.push(await this.scorecards.computeDepartmentScorecards(dept.id, w.start, w.end));
      const month = await this.scorecards.computeDepartmentScorecards(dept.id, fourWeeks.start, fourWeeks.end);
      if (month.size === 0) continue;
      const people = await this.prisma.user.findMany({ where: { id: { in: [...month.keys()] }, isActive: true, primaryDepartmentId: dept.id }, select: { id: true } });
      const scorers = people.filter((p) => (month.get(p.id)?.marks?.total ?? 0) > 0);
      const callPoints = month.values().next().value?.marks?.rates.call_points ?? 5;
      const peerSubtasks = await this.prisma.task.count({
        where: { deletedAt: null, parentTaskId: { not: null }, completedAt: { gte: fourWeeks.start }, assigneeId: { in: scorers.map((p) => p.id) } },
      });

      for (const p of people) {
        const series = perWeek.map((cards) => cards.get(p.id)?.marks?.total ?? 0);
        if (series.every((v) => v <= 0)) continue;
        if (!(await this.once('weekly_summary', monday, p.id))) continue;
        const card = month.get(p.id);
        const others = scorers.filter((o) => o.id !== p.id);
        const longTasks = await this.prisma.task.findMany({
          where: {
            deletedAt: null,
            isGroup: false,
            assigneeId: p.id,
            parentTaskId: null,
            status: { category: { in: ['todo', 'in_progress'] } },
            startDate: { not: null },
            dueDate: { gte: new Date(Date.now() + 5 * DAY) },
            subtasks: { none: { deletedAt: null } },
          },
          select: { title: true, startDate: true, dueDate: true },
          take: 20,
        });
        const long = longTasks.filter((t) => t.startDate && t.dueDate && (t.dueDate.getTime() - t.startDate.getTime()) / DAY > 14).map((t) => t.title);
        const tips = buildTips({
          mine: { calls: card?.marks?.stats.calls ?? 0, finished: card?.marks?.stats.tasks ?? 0, flags: perWeek[WEEKS_SHOWN - 1].get(p.id)?.marks?.flags ?? card?.marks?.flags ?? [], marksThisWeek: series[WEEKS_SHOWN - 1] },
          peers: { calls: others.map((o) => month.get(o.id)?.marks?.stats.calls ?? 0), finishedSubtasks: peerSubtasks },
          callPoints,
          longTasksWithoutSubtasks: long,
        });
        const thisWeek = Math.round(series[WEEKS_SHOWN - 1] * 10) / 10;
        await this.notifications.notify(p.id, 'weekly_summary', {
          marks: thisWeek,
          summary: `${trendText(series[WEEKS_SHOWN - 1], series[WEEKS_SHOWN - 2])} Here is how your last ${WEEKS_SHOWN} weeks looked. Only your own marks are shown.`,
          stats: [
            { label: 'This week', value: String(thisWeek), sub: 'marks earned', tone: 'blue' },
            { label: 'Last week', value: String(Math.round(series[WEEKS_SHOWN - 2] * 10) / 10), sub: 'marks earned', tone: 'slate' },
            { label: 'Best of 4', value: String(Math.round(Math.max(...series) * 10) / 10), sub: 'your top week', tone: 'green' },
            { label: 'Calls', value: String(card?.marks?.stats.calls ?? 0), sub: 'in 4 weeks', tone: 'violet' },
          ],
          meter: { title: 'This week against your best', value: thisWeek, max: Math.max(thisWeek, ...series, 1), caption: 'a full bar means your best week yet', tone: thisWeek >= Math.max(...series) ? 'green' : 'blue' },
          chart: {
            title: 'Your marks, week by week',
            unit: 'marks',
            bars: series.map((v, i) => ({ label: shortDay(weeks[i].from), value: Math.round(v * 10) / 10, current: i === WEEKS_SHOWN - 1 })),
          },
          sections: tips.length > 0 ? [{ heading: 'Ideas for next week', lines: tips.map((t) => `• ${t}`) }] : [],
          link: '/scorecard',
        });
        sent++;
      }
    }
    return sent;
  }

  /** Monday morning: a warm-up for the week. `todayKey` is the organisation's date (a Monday). */
  async mondayWarmUp(todayKey: string): Promise<number> {
    const today = new Date(`${todayKey}T00:00:00.000Z`).getTime();
    const friday = today + 4 * DAY;
    const tasksRaw = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        isGroup: false,
        assigneeId: { not: null },
        assignee: { isActive: true },
        status: { category: { in: ['todo', 'in_progress'] }, isReviewStatus: false },
      },
      select: {
        title: true,
        assigneeId: true,
        workMode: true,
        collaborators: { where: { status: 'accepted' }, select: { userId: true } },
        dueDate: true,
        heldDays: true,
        startDate: true,
        onHoldSince: true,
        onHoldReason: { select: { label: true } },
        status: { select: { category: true, requiresHoldReason: true } },
        parentTask: { select: { title: true, isGroup: true } },
      },
      take: 5000,
    });
    // every date below is the end date the task is judged against (moved later by the working days it waited On Hold)
    const tasks = tasksRaw.map((t) => ({ ...t, dueDate: t.dueDate ? effectiveDueDate(t.dueDate, t.heldDays, getOrgHolidays()) : null }));
    type Row = (typeof tasks)[number];
    const name = (t: Row) => (t.parentTask && !t.parentTask.isGroup ? `${t.parentTask.title} › ${t.title}` : t.title);
    const groups = new Map<string, { week: Row[]; carried: Row[]; held: Row[]; start: Row[] }>();
    for (const t of tasks) for (const person of peopleOf(t)) {
      const g = groups.get(person) ?? { week: [], carried: [], held: [], start: [] };
      const due = t.dueDate?.getTime();
      if (t.status.requiresHoldReason) g.held.push(t);
      else if (due !== undefined && due < today) g.carried.push(t);
      else if (due !== undefined && due <= friday) g.week.push(t);
      else if (t.status.category === 'todo' && t.startDate && t.startDate.getTime() <= friday) g.start.push(t);
      groups.set(person, g);
    }
    const cap = (rows: string[]) => (rows.length > 8 ? [...rows.slice(0, 8), `…and ${rows.length - 8} more`] : rows);
    const dayName = (d: Date) => d.toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' });
    let sent = 0;
    for (const [personId, g] of groups) {
      const total = g.week.length + g.carried.length + g.held.length + g.start.length;
      if (total === 0) continue;
      if (!(await this.once('week_warmup', todayKey, personId))) continue;
      const byDue = (a: Row, b: Row) => (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity);
      const sections = [
        { heading: 'Ending this week', lines: cap([...g.week].sort(byDue).map((t) => `• ${name(t)}: ${dayName(t.dueDate!)} ${shortDay(t.dueDate!.toISOString().slice(0, 10))}`)) },
        { heading: 'Still open from before', lines: cap([...g.carried].sort(byDue).map((t) => `• ${name(t)}: ended ${shortDay(t.dueDate!.toISOString().slice(0, 10))}, finish it now`)) },
        { heading: 'On hold: start again or cancel', lines: cap(g.held.map((t) => `• ${name(t)}${t.onHoldReason ? `: ${t.onHoldReason.label}` : ''}`)) },
        { heading: 'Ready to start', lines: cap([...g.start].sort(byDue).map((t) => `• ${name(t)}${t.startDate ? `: starts ${shortDay(t.startDate.toISOString().slice(0, 10))}` : ''}`)) },
      ].filter((x) => x.lines.length > 0);
      await this.notifications.notify(personId, 'week_warmup', {
        count: total,
        summary: `A new week. Move the tasks you are working on to In Progress, finish what ends this week and mark it complete. Add your customer calls on the day they happen.`,
        sections,
        link: '/',
      });
      sent++;
    }
    return sent;
  }
}
