# Shared work

Two ways several people share one task (owner, 1 December 2026). A task is one or the other. `tasks.work_mode` is `group`, `relay` or empty.

## Group project (`group`)

- One task, one status, one set of dates, one history. Anyone on it starts, holds, resumes, asks for more time, sends for review and completes it, for everyone.
- Chosen while creating the task by adding people, or later with "Add person". Added directly, no invitation, whoever does it (the manager is told when an employee does). Everyone belongs to the department of the task. No limit on the number.
- One row per person in `task_collaborators` (`joined_on`, `left_on`, `past_spans`). `tasks.assignee_id` stays one of them, so lists and notices have an owner.
- Joined later: counts from that day. Taken off: keeps the days before that day (added and taken off the same day: never counted). A manager, the creator or the person can take someone off. At least one person stays.
- Hours a day: each person has their own clock (`task_collaborators.timer_started_at`), with the same limits as any clock.
- Review: as for any task. It is their own work for everyone on it, so a manager on it cannot sign it off; an admin or head can.
- Subtasks: given to all of them or to chosen people.
- A person who is suspended or deactivated stops being counted (deactivated people come off open projects).

### Marks

- Each day: 75% of a day's marks while two or more are on it (setting `group_task_pct`), 100% while one is.
- Finishing share and the +1 for finishing: on their own days; the +1 for those still on it when it is completed.
- The 8-hour day is shared between all of a person's tasks as usual, so another task the same day lowers what this one earns that day.
- Approved leave days are not counted for that person.
- Late: 5% of what it is worth to them, for everyone on it at the end date.
- High priority extra: for people it was given to, not for whoever created it.
- Marks a manager sets by hand: each person still on it gets the share.

## Collaborators (`relay`)

- One after another. Each part has its own days and end date (`planned_start`, `planned_end`, `part_estimate`), placed after the part before. The task ends when the last part ends.
- Invited; they join when they accept. The next person must have accepted (or be removed) before the current one can finish their part or complete the task.
- "Finish my part" passes the task on. Finished late: every later part moves by as many working days.
- Only a manager changes part dates. No approval between parts; the last person sends it for review or completes it.
- Out of days (2 December 2026): when a part is finished after its end date and the days planned for the next person have already passed, the later parts are NOT moved on their own. The task goes On Hold with the reason "Needs more days" (earns nothing, nobody is marked late for the wait); the next person and the managers are told (`part_on_hold`). It goes back to In Progress by itself, within a minute, once a manager gives the part whose turn it is new dates (or an approved request moves the end date). If the next person still has days, nothing changes: the later parts move as above.
- The person whose turn it is can always put the task On Hold themselves when they cannot finish.
- "Finish my part" asks the first person to say what they did if they were never asked to describe their part.
- An approved request for more time on a task shared in turns gives those working days to the part whose turn it is; the parts after it follow.

## Asking for more time, or an earlier start (every person on a task)

- Anyone on a task (its owner, everyone on a group project, every collaborator, whoever assigned it) can send a request for a later end date or an earlier start date: Request button, "Ask for more time or an earlier start" (also linked from Change my dates). A reason is required. It reaches the manager and the Admins in the app; approving it changes the dates.
- The start date can be moved back up to 2 working days without asking (Change my dates); further back needs the request. The end date can be extended once by the person themselves, 1 to 3 working days, on the end date or the 2 working days before it; anything else needs the request.
- Marks: each person is scored on their own part only: its days, finishing share, +1, and late check against its own end date. Waiting time on hold or in review during a turn moves that part's end date.

## Before 1 December 2026

Tasks shared in turns have no days per part and keep working as before: the task's days are split by who worked them. The old "own copy each" group task can no longer be created (none was ever made).
