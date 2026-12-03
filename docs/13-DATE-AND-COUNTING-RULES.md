# Dates and counting: the rules on one page

Agreed 2026-11-27. A working day is 8 hours: 9:30 AM to 6:30 PM without lunch. Weekends, holidays and leave count nothing unless approved as overtime.

## The four dates

| Date | Meaning |
|---|---|
| Created | The day it was typed in. |
| Start | The first day of the work. |
| End | The last planned day. |
| Finished | The day it was marked Completed. |

All Tasks, the task page, the Timeline, the timesheet and the scorecard show start, end and finished.

## Adding work for past dates

- A task or subtask can start up to 2 working days back. Only an admin can go further.
- No approval is needed. The manager is told.
- Nothing counts while it waits in To Do. It does not move to In Progress by itself. Cancelling it without starting it gives nothing.
- **Started in the past, still running:** once it is moved to In Progress (or Completed), every working day before the day it was added counts in full. From then on, time counts while it is In Progress.
- **Both dates already over:** tick **Already completed**, or mark it Completed later. All its days are given at once, on its own dates. It cannot be put In Progress or On Hold.
- The owner can change the start date within the 2 days. The end date is changed by a manager.

- **Ticked off in the evening or on a weekend:** a task that counts by its own dates keeps all of them. That is one planned wholly on weekend or holiday days (each day counts as a whole day of overtime, once), or one that started on an earlier day. Only a piece begun and ended in the same stretch outside working hours is paid by the hours it took.

## Changing dates and the finish day

- The person doing a task moves its end date later by themselves **once**, in its last 2 days, by 1 to 3 working days, with a reason. Anything else is a request. Nobody but an admin moves an end date back into the past.
- When completing a late task, the finish day can be **at most 2 working days back** (an admin can go further). It applies at once and the manager is told. For an earlier day: complete it, then ask with **Counted as late: finished earlier**.
- Time a manager types in belongs to the **person who did the work**, never to the manager.
- Reminders never ask someone to start work whose dates are already over (it can only be completed), and held work is not reminded on weekends or holidays.

## Counting time

- **Created and started the same day:** that whole day counts from 9:30, whatever time it was added or started. Not if it was first started after 6:30 PM.
- **A future start date:** it is started by hand. A reminder is sent.
- **Time left** goes by the clock: what is left of today until 6:30 PM, plus a full day for each working day up to the end date.
- **Past the end date and still open:** "End date passed", then "Overdue". No hours left are shown.
- **Due in N working days** counts working days only.
- **Finishing day:** counts as a full day, less the hours it waited that day.
- **Finished early:** counts only up to the finish.
- **Finished late:** hours keep counting. Marks stop at the plan, less the late deduction.
- **Across two months** (start in one, end in the next): marks are split by the days worked in each.
- **End date in an earlier month** than the day it was completed or worked: all of it stays in the month of the end date.
- **Several tasks on one day:** they share the 8 hours. A task finished that day takes its share first. So "used" and "left" may not add up to the plan.
- **Main task and subtask:** as before (the same hour is never paid twice).

## Tasks planned in hours a day

Treated like day tasks, except that they have a clock.

- Past days of work added late count the planned hours each day. Planned hours never push a day past 8 hours; clocked time is always shown in full.
- When both dates are over, time already typed in is part of the plan, never added on top.
- From the day it is added, only clocked time counts.
- The finishing day counts the planned hours, or the clocked time if that is more. A task with nothing ever clocked still needs a manager (unless it was added for past dates).

## On Hold and In Review

- Waiting time is not counted as used.
- The end date moves **one working day for each day the task is still waiting at 6:30 PM and has waited 3 hours or more that day**.
- A wait that ends before 6:30 PM moves nothing.
- **A task that was not overdue when it was put on hold never shows an end date in the past.** While it waits, the end date is at least today.
- A task already overdue when it was put on hold keeps its past date.
- An end date typed by hand includes the waiting before it. Waiting after that is counted in full.
- A hold for **leave** never moves the end date: ask for more time.

## Scorecard

- "Finished" shows tasks and subtasks separately.
- Each is counted once: in the month it was completed, or in the month of its end date if it was completed later than that. Home counts the same way, and so does the "Tasks finished" part of the score.
- Tasks in To Do are listed as **Not started**. Finished work with no marks is listed too.

## Days planned over a date range (2026-11-30)

- Planned days are the working days from the start date to the end date, never less than 1.
- Work planned only on weekend or holiday days counts every one of those days: Saturday to Sunday is 2 days (16 hours).
- The same rule is used for tasks, subtasks and group tasks, on every screen and on the server (`countPlannedDays`).
- A finished subtask in the list shows the hours it really used, the same number as its own page and the Timesheet.
- From the "ends today" e-mail, staff ask for more time (the manager approves and the date moves). A manager adds the days directly.
