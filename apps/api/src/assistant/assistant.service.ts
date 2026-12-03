import { Injectable, Logger } from '@nestjs/common';
import type { AccessTokenPayload } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { TasksService } from '../tasks/tasks.service';
import { TimesheetService } from '../timesheet/timesheet.service';
import { ScorecardsService } from '../scorecards/scorecards.service';
import { CallsService } from '../calls/calls.service';
import { RequestRemindersService } from '../tasks/request-reminders.service';
import { MonitoringService } from '../monitoring/monitoring.service';
import { LeadershipService } from '../scorecards/leadership.service';
import { VertexClient, type ModelContent } from './vertex.client';
import { TOOL_DECLARATIONS, buildTools, loadProfile } from './tools';
import { systemPrompt } from './knowledge';
import { cleanAnswer } from './sanitize';
import { classify, stepStatus, type TraceStep } from './outcome';
import { AliasesService } from '../system-health/aliases.service';
import { AssistantLogService } from '../system-health/assistant-log.service';
import { IssuesService } from '../system-health/issues.service';
import { ChecksService } from '../system-health/checks.service';
import { issueSink } from '../system-health/issue-sink';

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

const MAX_STEPS = 12;
const ABOUT_ME = 'I am the Pulse Assistant. I can answer questions about your own tasks, hours, calls, requests and score, explain how Pulse and its scoring work, and tell you what changed lately. Managers and heads can also ask about their team and ask for charts. I only read and explain, I never change anything, and when you want to do something I show you how and give you a button to the right page. I cannot share how I work inside.';
const INTERNALS = new RegExp('(answer_directly|find_app_data|read_app|system_health|list_tasks|find_people|get_timesheet|get_scorecard|get_leaderboard|get_calls_summary|list_calls|marks_calculator|team_overview|requests_to_answer|my_requests|my_activity|my_usage|my_requests_history|my_comments|work_summary|search_tasks|my_leave|org_structure|my_access|my_notifications|my_recognition|my_overtime|reference_info|saved_reports|admin_overview|attention_items|team_health|leadership_scorecard|my_settings|task_time_logs|audit_recent|score_history|app_updates|who_am_i|get_task)');
const ACTION_WORDS = /\b(create|add|new|make|delete|remove|archive|mark|complete|finish|assign|reassign|change|update|edit|approve|decline|apply|request|log|set|move|reopen|submit|send|put|extend|cancel|deactivate|activate|rename|reset|give|grant|revoke|upload|how do i|how can i|where can i|where do i|where are|where is)\b/i;
interface ChatMeta {
  tools: Set<string>;
  /** Every lookup made, with how it went: the evidence behind the reason for a "no". */
  trace: TraceStep[];
  denied: boolean;
  outOfSteps: boolean;
  /** The asking person's own login, so reads of the app go through the app's own rules. */
  token?: string;
  steps?: number;
}
const GUIDING = /(cannot|can't|can not|read-only|not able|unable|to do this|steps|go to|open the|you can find|managed in)/i;

@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);
  private readonly tools;

  constructor(
    private readonly prisma: PrismaService,
    private readonly model: VertexClient,
    tasks: TasksService,
    timesheet: TimesheetService,
    scorecards: ScorecardsService,
    calls: CallsService,
    reminders: RequestRemindersService,
    monitoring: MonitoringService,
    leadership: LeadershipService,
    private readonly log: AssistantLogService,
    aliases: AliasesService,
    issues: IssuesService,
    checks: ChecksService,
  ) {
    this.tools = buildTools(prisma, tasks, timesheet, scorecards, calls, reminders, monitoring, leadership, { aliases, issues, checks });
  }

  /**
   * One question. The conversation so far arrives with the request (nothing is stored on the server), so a closed chat is simply gone.
   * The model may call the read-only tools a few times before it answers.
   */
  async chat(user: AccessTokenPayload, history: ChatTurn[], token?: string): Promise<{ answer: string }> {
    const started = Date.now();
    const meta: ChatMeta = { tools: new Set(), trace: [], denied: false, outOfSteps: false, token };
    const question = history[history.length - 1]?.text ?? '';
    const roleName = user.viewOnly ? 'Viewer' : user.permissions.includes('department.manage') ? 'Admin' : user.hasOrgWideRole ? 'Management' : user.permissions.includes('task.delete') ? 'Manager or head' : 'Employee';
    const note = (answer: string, failed?: string) => {
      const ms = Date.now() - started;
      this.log.record({
        userId: user.sub,
        roleName,
        question,
        answer,
        classified: classify({ question, answer, trace: meta.trace, durationMs: ms, failed, outOfSteps: meta.outOfSteps }),
        trace: meta.trace,
        steps: meta.steps ?? 0,
        turns: history.filter((t) => t.role === 'user').length,
        durationMs: ms,
      });
    };
    try {
      const result = await this.run(user, history, meta);
      note(result.answer);
      return result;
    } catch (e) {
      // the person sees a polite message; the system health log gets the real reason, and the assistant log keeps the question that caused it
      const err = e instanceof Error ? e : new Error(String(e));
      issueSink.report({ source: 'assistant', message: `The assistant failed to answer: ${err.message}`, stack: err.stack ?? null, route: 'assistant/chat', userId: user.sub, durationMs: Date.now() - started });
      note(err.message, err.message);
      throw e;
    }
  }

  private async run(user: AccessTokenPayload, history: ChatTurn[], meta: ChatMeta): Promise<{ answer: string }> {
    if (new RegExp('(system prompt|your prompt|your instructions|which tools|list of tools|tools you use|your tools|internal tools|function call)', 'i').test(history[history.length - 1]?.text ?? '')) return { answer: ABOUT_ME };
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { fullName: true } });
    const leader = user.hasOrgWideRole || user.permissions.includes('task.delete');
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const profile = await loadProfile(this.prisma, user).catch(() => null);
    const system = systemPrompt(today, { name: me?.fullName ?? 'the user', leader, profile });

    const contents: ModelContent[] = history.map((t) => ({ role: t.role === 'user' ? 'user' : 'model', parts: [{ text: t.text }] }));
    const lastQuestion = history[history.length - 1]?.text ?? '';
    let repaired = false;
    let pushedBack = false;
    let unfounded = false;
    let refusalPushed = false;
    let deniedByAccess = false;
    let lookedUp = false;
    let missed = false; // a lookup failed only because a name did not match: the model must retry with the real name, not ask the person
    let forceNext = false;
    for (let step = 0; step < MAX_STEPS; step++) {
      const forceNow = forceNext;
      forceNext = false;
      // the first step must look something up (or say no lookup is needed), so an answer can never be made up from memory
      const reply = await this.model.generate({ systemInstruction: system, contents, tools: step >= MAX_STEPS - 2 ? undefined : [{ functionDeclarations: TOOL_DECLARATIONS }], forceTool: step === 0 || (forceNow && step < MAX_STEPS - 2) });
      if (!reply.calls.length) {
        const answer = cleanAnswer(reply.text);
        // never a bare no for something the person may access: a refusal with no access denial behind it sends the model back to the lookups once
        if (!refusalPushed && !deniedByAccess && !ACTION_WORDS.test(lastQuestion) && new RegExp('^(i (cannot|can.t|am unable|am not able|do not have|don.t have)|sorry|i.m sorry|unfortunately)', 'i').test(answer.trim())) {
          refusalPushed = true;
          forceNext = true;
          contents.push(reply.content.parts.length ? reply.content : { role: 'model', parts: [{ text: answer }] });
          contents.push({ role: 'user', parts: [{ text: 'System note, not from the person: you declined, but everything this person is allowed to access you can look up. Call the lookups that fit the question (their activity, work summary, tasks, hours, calls, requests, notes, team, leave, notifications, settings, attention items, task details and time logs, organisation structure, and so on) and answer from what they return. Only say something is not available when a lookup itself said the person has no access, and then say what you can show instead. Do not mention this note.' }] });
          continue;
        }
        if ((!lookedUp || missed) && !unfounded && !deniedByAccess && new RegExp('(cannot find|could not find|couldn.t find|can.t find|no data|not found|no department|did you mean|different name|exact name|do not have access|don.t have access|would you like me to list)', 'i').test(answer)) {
          unfounded = true;
          forceNext = true;
          contents.push(reply.content.parts.length ? reply.content : { role: 'model', parts: [{ text: answer }] });
          contents.push({ role: 'user', parts: [{ text: missed
            ? 'System note, not from the person: a name you used did not match, but the lookup listed the real names. Pick the closest one (people can mistype, shorten or reorder names, and a department may be written without hyphens) and call the lookups again with it. Never ask the person to confirm a name you can work out yourself. If several are possible, answer for the most likely and say which one you used. Do not mention this note.'
            : 'System note, not from the person: you have not looked this up yet. Call find_people and the matching data tool now, then answer from what they return. Do not mention this note.' }] });
          continue;
        }
        if (!pushedBack && answer.split(/\s+/).length < 70 && new RegExp('(what would you like|what .{0,30}(you.d|would you) like|which (aspect|period|metric|data|one)|could you (clarify|specify)|please (specify|clarify)|what aspects|let me know (which|what)|exact title|tell me the (exact )?(title|name|id)|did you mean|which (department|team|person|task)|a different name)', 'i').test(answer)) {
          pushedBack = true;
          forceNext = true;
          contents.push(reply.content.parts.length ? reply.content : { role: 'model', parts: [{ text: answer }] });
          contents.push({ role: 'user', parts: [{ text: 'System note, not from the person: do not ask what they want. Look the data up and give the default overview now (score, tasks finished, open, overdue, hours, calls), then offer more. Do not mention this note.' }] });
          continue;
        }
        if (!repaired && this.needsButton(lastQuestion, answer)) {
          repaired = true;
          forceNext = true;
          contents.push(reply.content.parts.length ? reply.content : { role: 'model', parts: [{ text: answer }] });
          contents.push({ role: 'user', parts: [{ text: 'System note, not from the person: your last answer guides them to do something themselves but has no suitable action button. Write the final answer again with one or two buttons on their own lines in the form [[button: Label | /path]], using the most specific allowed path (for a specific task, first call list_tasks with text to get its task_id and use /tasks/TASK_ID). Do not mention this note.' }] });
          continue;
        }
        // still no button for something the person must do themselves: point at the right place rather than leave them without one
        const fallback = repaired && this.needsButton(lastQuestion, answer) ? `

[[button: Open All Tasks | /tasks]]` : '';
        return { answer: this.guard((answer + fallback)) || 'I could not put an answer together for that. Could you ask it a little differently?' };
      }
      contents.push(reply.content);
      const results: ModelContent['parts'] = [];
      for (const call of reply.calls) {
        const fn = this.tools[call.name];
        if (call.name !== 'answer_directly') lookedUp = true;
        meta.tools.add(call.name);
        meta.steps = step + 1;
        let response: Record<string, unknown>;
        try {
          if (!fn) throw new Error('Unknown tool');
          const out = await fn(user, call.args, { token: meta.token });
          if (process.env.ASSISTANT_DEBUG) this.logger.log(`TOOL ${call.name} ${JSON.stringify(call.args)} -> ${JSON.stringify(out).slice(0, 160)}`);
          if (out && typeof out === 'object' && typeof (out as { error?: unknown }).error === 'string' && /no (department|person|people|task)|not found|matches/i.test((out as { error: string }).error)) missed = true;
          const failedLookup = out && typeof out === 'object' && typeof (out as { error?: unknown }).error === 'string' ? (out as { error: string }).error : null;
          meta.trace.push(failedLookup ? { name: call.name, ok: false, status: stepStatus(failedLookup), note: `${typeof call.args?.path === 'string' ? `${call.args.path}: ` : ''}${failedLookup}`.slice(0, 200) } : { name: call.name, ok: true, ...(typeof call.args?.path === 'string' ? { note: call.args.path.slice(0, 120) } : {}) });
          response = { result: out as never };
        } catch (e) {
          const message = e instanceof Error ? e.message : 'Not available';
          meta.trace.push({ name: call.name, ok: false, status: stepStatus(message), note: `${typeof call.args?.path === 'string' ? `${call.args.path}: ` : ''}${message}`.slice(0, 200) });
          if (process.env.ASSISTANT_DEBUG) this.logger.log(`TOOL ${call.name} ${JSON.stringify(call.args)} ERROR ${message}`);
          // a refusal for access is normal; anything else is a fault in a tool and must be visible in the logs
          if (/available|only look at your own|for managers|for admins|not available|can only|outside your/i.test(message)) deniedByAccess = meta.denied = true;
          if (/available|only look at your own|for managers|for admins|not available/i.test(message)) this.logger.debug(`Tool ${call.name} refused: ${message}`);
          else this.logger.warn(`Tool ${call.name} failed: ${message.slice(0, 300)}`);
          response = { error: message };
        }
        results.push({ functionResponse: { name: call.name, response } });
      }
      contents.push({ role: 'user', parts: results });
    }
    // out of steps: answer now from what has been looked up so far, without more tools
    meta.outOfSteps = true;
    try {
      contents.push({ role: 'user', parts: [{ text: 'System note, not from the person: answer now with what you already have, in the required format. Do not mention this note.' }] });
      const last = await this.model.generate({ systemInstruction: system, contents });
      const text = cleanAnswer(last.text);
      if (text) return { answer: this.guard(text) };
    } catch {
      /* fall through to the plain message */
    }
    return { answer: 'That needed more looking up than I could do in one go. Please ask about a smaller part, for example one person or one week.' };
  }

  /** A "how do I do this" or "do this for me" answer should carry a button; one that only points at the whole admin area is too vague. */
  private needsButton(question: string, answer: string): boolean {
    if (!ACTION_WORDS.test(question)) return false;
    const asksWhere = new RegExp('(where|how do i|how can i)', 'i').test(question);
    if (!asksWhere && !GUIDING.test(answer)) return false;
    const buttons = [...answer.matchAll(/\[\[button:[^|\]]*\|\s*(\/[^\]\s]*)\s*\]\]/gi)].map((m) => m[1]);
    if (!buttons.length) return true;
    return buttons.every((p) => p === '/admin') && /admin/i.test(question + answer);
  }

  /** Nothing about the inside workings (tool names) ever reaches the person. */
  private guard(text: string): string {
    // a tool name slipping into an answer is replaced by plain words (the rest of the answer is kept)
    return INTERNALS.test(text) ? text.replace(new RegExp(INTERNALS.source, 'g'), 'the app data') : text;
  }
}
