# Scoring rules (full rulebook and audit notes)

Last audited: 2026-11-20. Code: `apps/api/src/scorecards/` (`task-credit.ts`, `scorecards.service.ts`, `call-credit.ts`, `overtime-credit.ts`), `packages/shared-types/src/{scorecard,workHours}.ts`. Date and counting rules on one page: `13-DATE-AND-COUNTING-RULES.md` (agreed 2026-11-27). Every number below is a default that an admin can change in Admin, Scorecard settings, unless marked fixed.

## 0. The daily rule (owner decision, 23 Dec 2026; applies to every period from 1 Oct 2026, past, present and future)

This section **replaces** section 2 items 1 to 9, 11 and 12 below for task marks (those are kept only as the history of the old rule). Code: `daily-marks.ts` (the pure rule, tested in `daily-marks.spec.ts`) and the "daily rule" block in `scorecards.service.ts`.

- **5 marks for every working day worked** (8 hours; less time pays in proportion, whole started hours). No sizes, no worth from the estimate.
- **Two or more tasks or subtasks running the same day**: each earns **75% of its own day** (2 tasks = 7.5 each, 3 = 11.25 each, one alone = 5). Every running task is paid its own day: the 8-hour day is NOT shared out first (fixed 23 Dec, it left parallel work unpaid, found while checking one employee's scores).
- **Cap: 20 marks a day** from working time. **Overtime** (manager approved) is paid by the hour on top and can go above the cap.
- **Subtasks**: the subtask worked that day owns the marks (they show in the main task too). When no subtask was worked that day, the main task earns.
- **Hours-per-day tasks** are paid by the hours (8 hours = 5 marks), without the 75% and per person.
- **Group tasks**: each person is paid for their own days.
- **Nothing for**: finishing, priority, late, on time, over budget, rework, underuse, overdue. Days On Hold, In Review or To Do earn nothing; leave earns nothing and lifts the target. Marks a manager gives by hand stay.
- **Calls**: as before. GCP-Tech: calls are a bonus on top. Pre-sales: calls and tasks count the same (existing 50/50 conversion).
- **Score out of 100**: unchanged better-half method (full marks = average of the better half of the team that month; score = marks / full marks x 100, capped at 100, quiet-month floor, leave lift, medals).
- **Created late**: a task created for today, or up to the 2 day limit back, counts from the start of its start day. An hours-based task needs the hours worked on each past day typed in (required).

## 1. The working day

- A working day is 8 hours (9:30 AM to 6:30 PM, lunch not counted). Weekends, company holidays and approved leave are not working days.
- A task is either **day-based** (planned in days) or **hours-per-day** (planned hours a day, 0.25 to 8 hours, raisable by the owner up to 8 in all after the first 30 minutes).
- Planned effort = working days between start and end (day-based), or days x hours a day (hours-based). This is the task's **budget**.

## 2. Task marks

1. **Worth** of a task = planned effort in days x the department's marks per day. A task counted by effort pays for effort, not for a flat amount.
2. **Daily share (85%, was 60% until 2026-11-30)** (hours are whole numbers, every started hour counts; one person is credited at most 8 hours a day: when several tasks run together the 8 hours are shared between them in whole hours, changed 2026-11-20; a task created for past dates and moved to In Progress gets every working day from its start date to the day it was entered as full 8 hour days, in the month they belong to): the part of the worth paid day by day while the task is In Progress. A day is credited by hours worked (hours-based) or by the hours it was In Progress (day-based); a task created and started the same day counts that day from 9:30; an hours-based task added late counts the planned hours on the earlier days, and its finishing day counts the planned hours (or the clocked time if more). Parallel tasks each earn their day in full.
3. **Finishing share (15%, was 40%)**: paid as soon as the task is finished. **A task that runs past a month** (2026-11-30): each month receives the finishing share of the days worked in it on the month's last working day, finished or not. What a month has received is never changed by a later end date, a late finish or a cancel. A month that closed while the task was still due inside it received nothing then; if the end date is later moved past that month, its share is paid with the completion, in the month of the completion. The end date "as it stood" at a month's end is read from the task's end-date history. A task entered after a month, with days in it, counts the same way (`month-share.ts`).
4. **Early finish** (changed 2026-11-20): finishing early earns nothing extra. The planned days that were not needed are not paid; only the hours really worked are. Under rule 10 a big plan that was barely used still goes to a manager first.
5. **On-time bonus**: none (the setting exists and is 0).
6. **Priority bonus**: High 20%, Urgent 30%, Critical 30%, only when a manager gave the task (not for self-created work).
7. **Late finish** (2026-11-30): **5% of the task's worth** is taken off once (10% when a manager gave a high-priority task). The finishing marks themselves are no longer cut (`late_credit_pct` is 100).
8. **Over budget**: work beyond 25% over the plan is credited at 85%. Only working-hours time counts toward this (weekend/holiday/outside-hours clocking is paid as overtime, not counted twice). Work past the estimate also auto-pauses the clock every 2 hours.
9. **Rework**: reopened work after a 60 minute grace is credited at 80%.
10. **Marks that wait for a manager** (earn 0 until someone decides, and must be decided by month end, see 12): finished with no recorded work; a task of 3 or more planned days finished having used under 40% of its plan. Work added for past dates (within the 2 working days) needs no approval since 2026-11-27. A manager awards the marks (worked out by the usual rules) or refuses them. The owner can use the 24-hour Remind button.
11. **Underuse deduction**: 5% when a plan of 3 or more days used under 40%.
11b. **Who gets the hours of a day** (2026-11-30, found by auditing every task): when more than 8 hours are asked of one day, hours really on the clock come first, then the work finished that day, then the rest. A task whose planned days are used up takes only what is left over. Work added for past dates counts as finished on its end date. A task created without an owner and given to someone later counts its earlier days for that first owner. A task typed in after its start and finished without ever being In Progress counts its days like any finished task.
12. **Group tasks**: a shared task pays 75% of its marks to each assignee's share.
13. **Cancelled tasks**: keep the daily-share marks for the days they were worked. They are labelled Cancelled and earn no finishing share.
14. **Subtasks** (changed 2026-11-20): a subtask is work like any task. It earns for its own hours In Progress at the same marks a day (its planned days times the department's points), with the same daily and finishing shares, late and over-budget rules. Its main task gives up the days a subtask of the same person was worked and its planned days shrink by the same amount, so one hour is never paid twice. While its subtasks are worked the main task still earns a small share (10% by default, admin setting) of the day marks for those hours, and its full day when no subtask is worked or a subtask is on hold. Every subtask counts: the old bonus of 3, 6 or 10 percent and the limit of 5 subtasks a month are gone. Because scores are worked out live from the tasks, every existing subtask is counted the new way.
15. **Leave**: days on approved leave earn nothing and do not count against the person.
15b. **Weekend-only tasks**: a task or subtask counted in days whose start and end dates are ALL weekend or holiday days (for its owner) is overtime by itself once the work has started, with no request (`autoOffDays`). **A full day counts from 9:30 AM until it is marked Completed, or until now while it is open** (2026-12-26, `offDayMinutes`): working hours without lunch, every started hour, at most 8; time on hold or in review is left out. An earlier day of a task that stayed open counts up to its end; days after completion count nothing, and neither does a day before the work was started. A task started in the evening still counts from 9:30. Work started and finished before 9:30 counts the time it took (working on past 9:30 never pays less than stopping there). Night work that runs past midnight into a day outside the task's dates is not counted: ask for overtime for it. A half day stops at 4 hours. Several such tasks on one day share the 8 hours in whole hours. A task whose only work is overtime still appears on the scorecard.
15c. **Created in the evening on a weekend or holiday** (2026-12-26, owner's rule, not shown in the app): when the task or subtask was created at 5:00 PM or later on that day, that day counts from the time it was created (not from 9:30) until it is marked Completed, by the clock, every started hour, at most 8 (4 for a half day). If the finish day was claimed afterwards (stored as 12:00 UTC), the click on Completed that day is the end. Later days count from 9:30 again.
15d. **Half day** (switched on for working days 2026-12-26; before this only weekend overtime used it): a half day task counted in days gets at most 4 hours and 2.5 marks a day. Tasks counted in hours are never cut. It counts only while the task still starts and ends on the same day (`isHalfDay`): a half day later given more days is a full day task.
15e. **Start date to end date** (2026-12-26, from 1 October 2026): a task earns day marks, and shows day hours, only from its start date to its end date (end date plus hold days), and never after the day it was finished (`inTaskWindow`). Hours clocked outside that window are shown but earn no marks. Approved overtime and approved marks are not limited. The day of grace only stops the late deduction; it earns nothing.
15f. **Evening weekend creation, completion after** (extends 15c, not shown in the app): created at 5 PM or later and not completed that day, that day counts only up to 7 PM; completed that day, it counts to the finish. Later days are normal days inside the start to end window.
15g. **Finish time**: completing outside 9:30 AM to 6:30 PM of a working day asks "just now or earlier"; earlier needs date and time (at most 2 working days back, admins further). The real time is stored.
15a. **Hours used** (overtime included): for a task counted in days the hours used are the hours worked in working time PLUS the overtime hours (a weekend or holiday day as in 15b, or 8 hours when a manager approved it; an evening its hours, at least 1); a short piece finished entirely off hours is its hours once, never also as overtime hours. One number on every screen (scorecard, task page, task list, both timesheets), worked out once by `ScorecardsService.workedHours`. For a task counted in days it is the whole hours worked after the 8 hour day is shared between the tasks running that day (finishing day first, a main task showing only what its subtasks did not take); it is NOT limited by what the task is worth (only the marks are). A task counted in hours per day shows its clock time to the nearest hour in the scorecard (never 0 when something was logged).
16. **Hold and review time**: counted by the hour and earns nothing. It moves the end date one working day for each working day on which the task is still waiting at 6:30 PM and has waited 3 hours or more that day (changed 2026-11-27). The day a task is finished counts as a whole 8 hours, less the hours it waited that day (the one exception to counting real hours). On that day the finishing task keeps its hours first, and any other task or subtask running the same day shares only what is left of the 8 hours; if two tasks finish on the same day they share it between them. A task counted in hours (not days) is paid by its logged hours, also on its finishing day. Marks of the whole task are recomputed from the new dates.

## 3. Overtime and outside working hours

- **Day-based task**: needs a request that a manager approves. A weekend or holiday day counts as a **whole working day** (8 hours, capped at 8 hours a day, no hours to type). A working-day evening or early start counts the hours given (capped at 4 hours a day per person across tasks). Pending requests earn nothing. Completing a task on a weekend or holiday asks the overtime question automatically.
- **Hours-per-day task**: hours clocked on a weekend or holiday are paid automatically as overtime (no request, up to the whole 8 hour day). On a working day every clocked hour, also before 9:30 or after 6:30, is paid as a normal hour; the outside-hours overtime and bonus need an approved request.
- **Pay**: every overtime hour is an eighth of a working day's marks for that task, on top of the days. These are the normal marks for that hour.
- **Bonus** (2026-11-30): on top of those normal marks, weekend, holiday and outside-office-hours work earns **10% of them again** (setting `outside_hours_bonus_pct`, Admin, Scorecard settings). Calls approved as outside working hours use the same percentage. The bonus is listed under Extra marks, counts in the person's marks, and is left out when the department's targets are worked out, so one person's bonus never raises what colleagues must reach. A score is still at most 100, so for someone whose marks are already past what 100 needs the bonus raises the marks and not the score.
- A task or subtask created and finished entirely outside working hours earns just its hours as overtime (normal marks and the bonus) without a request. It takes nothing from the 8 hour day: the other work of that day keeps its full marks. This never applies to a task that counts by its own dates (2026-11-29): one planned wholly on weekend or holiday days, or one that started on an earlier day.
- A day-based task or subtask whose start and end dates are all weekend or holiday days is overtime by itself, counted from 9:30 AM until it is completed (see 15b), once, with nothing to request. An approved request for the same day counts the whole day instead.
- Overtime hours are not also counted toward the over-budget cut.

## 4. Calls (changed 2026-11-30)

- A call counts when its details are complete and it lasted at least 1 minute.
- A call is paid for its **length only** (customer rule removed 2026-12-11, owner). A typical call earns the department's call points (5); shorter earns less, longer more. A person's minutes for the day add up; after the first hour they count half.
- A typical call is the department's middle (median) call length in the 90 days before the period, kept between 15 and 60 minutes (30 when there are fewer than 10 calls).
- With a typical call of 30 minutes: one call of 30 minutes earns 5; 15 minutes earns 2.5; one hour earns 10; two hours earn 15; three 10 minute calls on one day earn 5 (the same as one call of 30 minutes).
- One person is paid for at most 8 hours of calls a day.
- **Outside working hours**: once a manager approves, the call earns the same as on a working day plus 10%.
- Converted calls (task turned into a call) keep the task's own date, any past day.

## 5. Score out of 100, medals (changed 2026-11-30)

- **Full marks = the average marks of the better half of the team** in that period (3 of 5, 2 of 4). Nothing from earlier periods is used.
- **Score = your marks / full marks x 100, never above 100.** Marks above full marks still show in the marks; the score stays 100. The average of the better half is never above the best, so the person at the top always reaches 100.
- **Where tasks lead (GCP-Tech)**: task marks are compared with full task marks. Calls then recover up to 10% of the points still missing, in proportion to the team's call marks, so calls alone never pass the top task person.
- **Tasks and calls weigh the same (GCP-Pre-sales)**: a call mark is converted by how the better half's task marks compare with its call marks (`task_share_pct` 50), then added to task marks and compared with full marks. With no task work at all in a period calls alone decide, and the other way round.
- **Other departments**: task and call marks add up.
- **Finished work**: each task or subtask completed in the period, with work behind it, earns 1 more mark (setting `variable_scoring.finished_task_marks`). Late work already earns less (part of the finishing marks, and the overdue deduction), so there is no separate on-time part.
- **Bonus** marks count in the person's own marks and are left out of full marks.
- **While a period is running**, full marks also count work in progress that can still be finished inside it (not work still in To Do, on hold, waiting for marks, or ending later). It never adds to anybody's own marks.
- **Quiet period**: full marks are never below 25% of what a fully busy person could earn, so a quiet month cannot hand out 100.
- **Leave and joining mid-period**: the person's marks are lifted to a whole period, as before.
- Scores are worked out live and are **not locked**: a change to old work changes that month's scores (the owner's choice, while the rules are being refined).
- Top three in a department each month get Gold, Silver, Bronze.
- Only people with the Employee role in a department are scored. Every active person must belong to a department (a System Health check, `scoring_coverage`, warns otherwise).
- The score screen says in two lines what 100 needs and how many marks the person has.

## 6. Managers and heads

- Scoring styles (10 Dec 2026, owner): the Projects style is gone. Only GCP-Tech (Tech style) and Pre-sales have default rules; any other department is "no scoring rules yet": people log tasks, nobody is scored, and a task shows no marks, until an admin picks a style for it in Admin, Scoring rules. Sales (Calls-led) and Support (Tickets-led) styles still exist but are no longer picked by name.
- Only employees are scored. Managers, heads, Management, admins (without the Employee role) and Viewers have no score. The leadership scorecard was removed on 2026-12-07 (owner).

## 7. Audit findings and what was done

| Finding | Status |
| --- | --- |
| Marks followed the estimate more than the work (early finish paid 100%, estimate raisable, parallel tasks full day) | Fixed: far-under-plan tasks (3+ days, under 40% used) wait for a manager; raise limited to 8 hours a day |
| Cancelled tasks | Verified: keep daily-share marks, now labelled |
| Calls flat per call; 2 minute call = 60 minute call; call overtime flat | Fixed: duration-based metric, 8 hour a day cap, 10% outside-hours bonus |
| Weekend/holiday hours counted toward over-budget cut and also paid as overtime | Fixed |
| People without a department not scored | Fixed: reconcile removes department-less Employee roles; scoring coverage check |
| Managers' and heads' own tasks and calls earn nothing | Decided 2026-12-07: only employees are scored (section 6) |
| Marks waiting for a manager stay 0 | Kept by decision; must be decided by month end (daily reminders in the last 3 working days and first 5 days of next month; admins told what was left over) |

## 8. Which month work belongs to, and today (2026-12-01)

- A month is the calendar month in India time. A call belongs to the date written on it; a day of work to that day. Nothing is ever counted in two months.
- Thanks listed on a month's scorecard are those received in that month. A task whose marks wait, or were refused, is listed only in its own month (the day it was finished, or its end date when finished in a later month).
- Today counts only the working time that has passed since 9:30, also for a task created already In Progress (no stage history). The limit is on the person's whole day: all tasks together never show more hours than have passed. Time on the clock and a task finished today (which keeps its whole day) come first; open tasks share what is left.
- Viewers are not scored.

## 9. Shared work (2026-12-01)

- Group project: each person earns 75% of a day's marks while two or more are on it, from the day they join to the day before they leave, leave days excluded.
- Collaborators: each person is scored on their own part, with its own days and end date.
- Details: [15-SHARED-WORK.md](15-SHARED-WORK.md).

