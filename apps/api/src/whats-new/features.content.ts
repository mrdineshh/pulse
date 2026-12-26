/**
 * Everything Pulse can do, in simple words, grouped by area. This is the guide shown in the "Everything in Pulse" window.
 * KEEP IT SHORT AND CURRENT: only the main idea of each feature, and change it whenever a feature is added, changed or removed.
 * Shown to people as "All features" (the menu and Settings). The separate "What's new" screen was removed on 1 Dec 2026.
 */
export interface FeatureItem {
  title: string;
  text: string;
  /** Only managers and above see items marked 'managers'. */
  audience: 'all' | 'managers';
}
export interface FeatureGroup {
  title: string;
  items: FeatureItem[];
}

const all = (title: string, text: string): FeatureItem => ({ audience: 'all', title, text });
const mgr = (title: string, text: string): FeatureItem => ({ audience: 'managers', title, text });

export const FEATURE_GUIDE: FeatureGroup[] = [
  {
    title: 'Tasks',
    items: [
      all('Every task has an owner', 'A task is never left for the team: it always belongs to one person. When you create a task without choosing anyone it is yours, a manager can pick someone else, and an owner can be changed but never removed. A person who leaves has their open tasks handed to their manager first.'),
      all('Create a task', 'Give it a title, start and end dates, a priority and an estimate. A task you create is yours. Press + to add more people and choose how they work: a group project, where everyone works on it together, or collaborators, who work one after another.'),
      all('Group project', 'Everyone works on one task at the same time: one status, one set of dates and one history. Anyone on it can start it, put it on hold, send it for review, ask for more time or complete it, and the others see it at once. People are added directly with no invitation, from the team of the task, as many as needed. Each person can clock their own hours, and a manager adding or correcting time chooses whose it is. Add or remove people later from the task page.'),
      all('Collaborators', 'People work one after another. Each has their own number of working days, which start after the part before, and joins once they accept. When your part is done press Finish my part and the next person is told. They must have accepted first. If a part is finished late, the later parts move by as many days. If it is finished so late that the days planned for the next person have already passed, the task goes On Hold with the reason Needs more days, the next person and the managers are told, and it carries on by itself once a manager gives the part new dates. The person whose turn it is can also put the task On Hold when they cannot finish. Only a manager changes the dates of a part. Press Finish my part and, if you were never asked to describe your part, say what you did. The last person sends the task for review or completes it.'),
      all('Statuses', 'A task moves through To do, In Progress, On Hold, In Review and Completed (or Cancelled). Marks are earned only on the days it is In Progress.'),
      all('Subtasks', 'Split a task into smaller parts, each with its own dates and owner. A subtask earns marks for its own hours In Progress, like any task, and its main task gives up those hours so nothing is paid twice, keeping a small share (10% by default) of the marks for them while its subtasks are worked, and its full day when none is; every subtask counts, with no limit a month. Employees ask a manager to change a subtask\'s dates.'),
      all('Time and the clock', 'A task counted in days shows the hours it was really In Progress, in whole hours (every started hour counts: 5.1 hours is 6), and marks follow the same whole hours. A task entered with an earlier start date counts the working days from that start date up to the day before it was entered as full 8 hour days, then its real hours. A working day is 8 hours, and when several tasks run on the same day the 8 hours are shared between them, so each shows only its part (the scorecard says so under Where your marks came from). A task counted in days needs no clock. A task counted in hours has a clock: clock in and out, and it stops by itself at 6:30 PM.'),
      all('On hold, in review and leave', 'Pause a task with a reason, or send it for review. Waiting is counted by the hour of working time (a working day is 8 hours, 9:30 AM to 6:30 PM without the lunch hour): every hour On Hold or In Review earns no marks. The end date moves one working day for each day on which the task is still waiting at 6:30 PM after 3 hours or more of waiting that day; a wait that ends before 6:30 PM moves nothing. A task that was not overdue when it started waiting never shows an end date in the past. Hover the Updated end date on the task to see exactly why it moved. When a task is finished, that day counts as the whole 8 hours less the hours it waited that day; other tasks running that day only share what is left. When you go on leave your tasks are held and go back to In Progress when you return; those days earn nothing either, but the end date does not move by itself, so ask for more time. A task or subtask whose subtask end date reaches past its main task puts the main task on hold until its end date is moved. An end date you type by hand is the final end date: the days already waited are part of it.'),
      all('Review', 'Send finished work for review; a manager or head opens it in a pop-up, writes anything they want, attaches files, and approves it or sends it back. Time in review counts like time on hold.'),
      all('Requests', 'Ask for more time, a change of dates, archive or delete, or marks. The Pending requests button on a task lists everything you sent that is still waiting, and you can remind the person who decides once every 24 hours.'),
      all('Notes and history', 'Write work notes, mention people and attach files. The activity log shows every change on a task and its subtasks.'),
      all('Deadlines', 'The working day after the end date is a day of grace; after that the task is overdue. You can extend the end date once, by up to 3 working days, on the end date or the 2 working days before it.'),
      all('Dates on a task', 'Created is the day it was added. Start date is when the work begins and End date is when it is due. Finished on is the day the work was really done and Marked as finished is the day Completed was pressed. Marks and hours count only from the start date to the end date, never after the day it was finished: a task that ends on Friday and is marked on Monday counts up to Friday, and the Monday is only a day of grace. Approved overtime, extra time and marks a manager approves are added as before. If you mark something Completed outside working hours, you are asked whether you finished it just now or earlier.'),
      all('Finished earlier than you marked it?', 'On your own task completed after its end date, use Counted as late: finished earlier, choose the day the work really ended and send it. Your manager approves it in the requests list.'),
    ],
  },
  {
    title: 'Views',
    items: [
      all('Home', 'Your progress (tasks and subtasks finished this month against those still open; a task with subtasks counts as its subtasks and itself), open work, the clock and a week planner showing what runs each day.'),
      all('All Tasks', 'Every task you may see, with search, filters that stay as you leave them (including In Progress, In Review, Blocked, On Hold, Completed, Cancelled and Overdue) and a My tasks button.'),
      all('List and Board', 'All Tasks has a List, Board and Calls switch at the top: List is the table, Board is the Kanban view (cards in columns by status, drag a card to change its status) and both keep their own filters. The list and the board show one month at a time with every task of that month (use the arrows to move between months); searching or filtering by date looks across all months. Select all ticks every task shown. On the Board, My tasks shows all your tasks and subtasks (each subtask names its main task) and you can move them between columns; turn it off and only tasks remain.'),
      all('Ask for more time or an earlier start', 'Anyone on a task can ask for a later end date, or a start date more than 2 working days back, with Request something, then Change my dates, then the Ask your manager link (someone who cannot change dates themselves finds Ask for more time or an earlier start straight in the menu). Give a reason. Your manager and the Admins are told in the app, and the dates change when it is approved. Up to 2 working days back the start date can be moved without asking, and the end date can be extended once, by up to 3 working days, near the end.'),
      all('Timesheet', 'Timeline shows the tasks and hours of your team, counted inside the period you choose (an employee sees their own department and can open only their own tasks; a manager or head sees every department they run); employees see there their hours a day on a task (today is left out until it is over, as on the Timesheet), and managers what is finished, in progress, waiting and overdue. The Timesheet lists each person with their tasks (active plus completed in the period), completed, overdue, the hours a day on average (today is left out until it is over) and their calls, all as plain bold numbers. Press a row to open it: hours on tasks, hours on calls and both together, the task that took the longest and the shortest, the busiest day, and a note when the marks of a task count in another month. Press the name to see their score, an hours chart and each day with its tasks, time entries and calls.'),
      all('Search', 'Press Ctrl K to find tasks and subtasks from anywhere.'),
      all('Change it from the row', 'Click the status of a task in the list to move it (moves that need a reason, a review or a finish open the task instead). Managers can also click the priority or the owner to change them, without opening the task.'),
      all('Due countdown', 'Under the dates the list says what is left: Due in 3h, Due tomorrow, Due in 4 working days, or 2 working days late, in red. The hours left go by the clock: what remains of today until 6:30 PM plus a full day for each working day up to the end date.'),
      all('Previous and next task', 'The arrows at the top of a task go to the previous and next task of the list you came from. The details panel is always on the right.'),
      all('Pulse Assistant', 'The Ask Pulse button (bottom right) opens a chat that answers questions about your tasks, hours, calls, score and how Pulse works, and what changed lately. Managers and heads can ask about their team. It can read anything in Pulse you are allowed to open, and nothing more. It only reads and explains, never changes anything. Your questions are logged for admins so it can be improved; the chat itself is cleared when you close it.'),
    ],
  },
  {
    title: 'Calls',
    items: [
      all('Customer calls', 'Log each call with the customer, date, length and what happened. A call is paid for its length against a typical call, with at most 8 hours of calls a day paid for one person; splitting a call adds nothing. A task can be turned into a call. A call outside working hours that a manager approves earns the same plus a tenth.'),
      all('Adding past work', 'A task, subtask or call can be added for today or up to 2 working days back. Anything older cannot be added. No approval is needed and the manager is told. For a task or subtask, the working days before the day you add it count in full once you move it to In Progress or complete it, and when both dates are over you can tick Already completed. You can change its start date within those 2 days; the end date is changed by a manager. A task turned into a call keeps its own date, whichever day that was, and its owner can edit it at any time (any information, any past date, any length) without asking a manager.'),
    ],
  },
  {
    title: 'Marks and the scorecard',
    items: [
      all('Marks and your score', 'You earn marks for each day a task is In Progress and for finishing it. 85% of the marks of a task are earned day by day and 15% when it is finished; finishing late takes 5% off. A task that runs into another month pays each month its own share. Full marks are the average of the better half of your team that month, and your score is your marks against it, up to 100. A short note under your marks says what 100 needs and what is still missing.'),
      all('Extras and deductions', 'Finishing on time earns no extra bonus, but finishing late, going over the time, reopened and overdue tasks take marks away. The scorecard lists each one.'),
      all('Overtime and outside working hours', 'Work outside working hours (before 9:30 AM, after 6:30 PM, weekends, holidays) is paid by the hour: every hour is an eighth of a working day\'s marks for that task, on top of the days (up to 4 hours a day), and a bonus of 10% of those marks on top, shown under Extra marks. A day-based task has no clock, so ask for overtime on the task (or answer the question when you complete it on a weekend or holiday): a weekend or holiday day counts as a whole working day once a manager approves it. A task planned only on weekends or holidays needs no request: it counts until you mark it completed, at most 8 hours a day and 4 for a half day task. An evening on a working day counts by the hours you give. On an hours-a-day task you can raise the planned hours a day yourself, up to 8 in all. An hours-based task clocked on a weekend or a holiday is paid for its clocked time with no request. A task or subtask created and finished entirely outside working hours earns just its hours as overtime with no request (a few minutes counts as 1 hour on a day-based task; an hours-based task counts the time clocked), without touching the marks of your day work. Customer calls always need a request for any outside-hours extra.'),
      all('Marks on shared work', 'On a group project each person earns 75% of the marks for the days they are on it, while two or more people are on it, and 100% for days alone. Someone added later earns from that day, and someone taken off keeps the days before. Approved leave days do not count for that person, and finishing late takes the 5% off everyone on it at the end date. With collaborators each person is scored on their own part, with its own days and end date. Tasks shared before 1 December 2026 keep splitting their days by who worked them.'),
      all('Leaderboard and rewards', 'The top three in each department each month get Gold, Silver and Bronze. You can thank a colleague, and badges reward clean months and extra effort.'),
      mgr('Marks decisions', 'Marks that wait for a decision have Give marks and No marks buttons on the task. Reopening work sends it back with a new end date. Marks also wait for a decision when a task of 3 or more planned days is finished having used under 40 percent of its plan. They must be decided by the end of the month: in the last 3 working days and the first 5 days of the next month, everyone who can decide is reminded daily, and admins are told what was left over.'),
    ],
  },
  {
    title: 'Notifications and reminders',
    items: [
      all('Notifications', 'The bell, desktop alerts and email say in the title what happened; click one to read what to do. A request names who is asking, what they want, the task and the reason. A new one also shows in the bottom corner with a Read it button. Emails go out between 8 AM and 8 PM (a reminder that waited overnight is only sent if it is still true), and you choose which emails you get in Settings. Desktop alerts arrive while Pulse is open in a tab; closed, it sends none to the computer (the phone app still does).'),
      all('Reminders', 'A list of what needs you at 9:30 on working mornings, due-soon and due-today reminders, overdue reminders every 2 days, and a reminder every 2 days for a task still in To do.'),
    ],
  },
  {
    title: 'Reports',
    items: [
      all('Reports', 'Build charts and tables on tasks, time and people, save and share them, and have them emailed on a schedule.'),
    ],
  },
  {
    title: 'People and access',
    items: [
      all('Viewer', 'A Viewer sees everything except the Admin console and can add, change or delete nothing. They can still download files and reports, ask Pulse, change their own settings and report a bug. They are not scored and cannot be given work.'),
      all('Who is scored', 'Only employees in a department with scoring rules are scored. Today that is GCP-Tech and Pre-sales. Other departments log tasks the same way, but nobody there is scored and a task shows no marks until an admin chooses a scoring style for the department in Admin, Scoring rules.'),
      all('Roles', 'Employee, Manager, Head of Department, Management, Viewer and Admin. If you hold several roles, Viewing as lets you choose which one you act as.'),
      mgr('Requests to answer', 'Settings lists every request waiting for a manager, head or admin: who is asking, what they want, the task, the reason and what approving will do, each with Approve and Decline. A To answer badge counts them, and an unanswered request goes up to the head after 2 days.'),
      mgr('Extra access', 'Give a person or team an extra view or ability, such as the Timesheet or Scorecards, without changing their role.'),
      mgr('Deactivating someone', 'Their open work goes back to To do and to their manager to reassign. They keep the marks they earned.'),
    ],
  },
  {
    title: 'Admin',
    items: [
      mgr('People and structure', 'Add and switch off users, set departments, heads and managers, and choose what each role may do.'),
      mgr('Work setup', 'Workflows, priorities and custom fields, SLA policies, on-hold reasons, holidays and the scoring rules.'),
      mgr('Records', 'Access history shows every page, click, saved change and sign-in in plain words (for example Opened the Employee Timesheet page, Moved a task to another status, Signed in with Google), with the name of the page, the result (Done or why it failed) and how long it took. Archived tasks can be restored or deleted. Bug reports and announcements are managed here; admins are told of every new bug report at once, on any day, in the app, on the desktop and by email.'),
      mgr('System health', 'Watches the whole app, also for problems nobody reports: every error on the server and in every browser is recorded and grouped, explained in plain words by the AI, checked by self-checks, and timed. The Overview is one page: a status line, open and serious issues, who was affected in the last day (with a click to open the problem), one chart of problems per day, and what the AI has cost this month in rupees with where the month is heading; explanations are limited to 10 a day to keep the cost small. The self-checks run by themselves every 15 minutes and only the latest run is shown. The system health mails (an alert at once for a serious problem, and a short summary each morning) go only to sujeeth.k@econz.net. The Assistant tab logs every question put to the assistant with how it went and why any no was given, and you teach it a name in one click or mark an answer as left as it is.'),
      mgr('Integrations', 'Outgoing email (SMTP) is the only integration.'),
    ],
  },
  {
    title: 'Good to know',
    items: [
      all('Look and feel', 'The top of every page is now one slim row on a plain surface, and the alert reminder is one line you can hide for 30 days or for good. Pulse uses the light theme for now (the dark theme is switched off while it is reworked), with soft pastel colours, cards and numbers that come in with motion, and the Pulse line beating while something loads. Every dropdown, filter and calendar looks and works the same, and pages open at the top.'),
      all('Report a bug', 'The Report a bug button sends a note and a screenshot straight to the admins.'),
      all('Pulse on your phone', 'The Pulse app for Android and iPhone is the same Pulse in a phone layout: a bottom bar for Home, Tasks, Timeline or Timesheet, and Scorecard, with everything else under More, pop-ups that rise from the bottom, and pick lists that open as a sheet. It always shows the latest Pulse, so nothing needs updating when Pulse changes. Alerts reach your phone even when the app is closed; tap one to open the page it is about. You can also open pulse.econz.cloud in your phone browser.'),
    ],
  },
];
