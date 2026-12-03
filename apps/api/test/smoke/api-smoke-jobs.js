// Smoke test, part 2 (workflow edge cases, background jobs, reports). Throwaway local DB only:
//   DATABASE_URL=postgresql://… JOBS_TOKEN=… API_BASE_URL=http://localhost:3100/api/v1 node test/smoke/api-smoke-jobs.js
// Needs direct DB access to back-date timers/due dates, so it can never run against a managed environment.
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const BASE = process.env.API_BASE_URL || 'http://localhost:3100/api/v1';
if (!process.env.DATABASE_URL || !/localhost|127.0.0.1/.test(process.env.DATABASE_URL)) { console.error('Refusing to run: DATABASE_URL must point at a local throwaway database.'); process.exit(1); }
const RUN = Date.now().toString(36);
let pass = 0, fail = 0;
const out = [];
const check = (n, c, x) => { if (c) { pass++; out.push('  PASS ' + n); } else { fail++; out.push('  FAIL ' + n + (x !== undefined ? ' -> ' + JSON.stringify(x).slice(0, 300) : '')); } };
async function api(method, path, token, body) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
}
const login = async (email) => (await api('POST', '/auth/dev', null, { token: email })).body.access_token;
const day = (n) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + n); return d.toISOString(); };
const tick = async () => { const r = await fetch(BASE + '/internal/jobs/tick', { method: 'POST', headers: { 'x-jobs-token': process.env.JOBS_TOKEN || 'local-jobs-token' } }); return r.json(); };

(async () => {
  const admin = await login('sujeeth.k@econz.net');
  const depts = (await api('GET', '/departments', admin)).body;
  const dev = depts.find((d) => d.slug === 'development');
  const roles = (await api('GET', '/roles', admin)).body;
  const rid = (n) => roles.find((r) => r.name === n).id;
  const mk = (email, name, role, extra = {}) => api('POST', '/users', admin, { email, full_name: name, primary_department_id: dev.id, work_country: 'India', work_state: 'Karnataka', role_ids: [rid(role)], ...extra });
  const mgrU = (await mk(`t2.mgr.${RUN}@econz.net`, 'T2 Manager', 'Manager')).body;
  const empU = (await mk(`t2.emp.${RUN}@econz.net`, 'T2 Employee', 'Employee', { manager_id: mgrU.id })).body;
  const mgr = await login(`t2.mgr.${RUN}@econz.net`);
  const emp = await login(`t2.emp.${RUN}@econz.net`);

  const wf = (await api('GET', '/workflows', admin)).body.find((w) => w.is_default);
  const st = (await api('GET', `/workflows/${wf.id}/statuses`, admin)).body;
  const S = (k) => st.find((s) => s.key === k);
  const mkTask = async (title, extra = {}) => (await api('POST', '/tasks', mgr, { title, department_id: dev.id, assignee_id: empU.id, start_date: day(0), due_date: day(4), estimate_value: 1, estimate_unit: 'hours', ...extra })).body;

  // --- hold reason
  const reasons = (await api('GET', '/on-hold-reasons', admin)).body;
  const t1 = await mkTask('hold flow');
  await api('POST', `/tasks/${t1.id}/transition`, emp, { to_status_id: S('in_progress').id });
  const hold = await api('POST', `/tasks/${t1.id}/transition`, emp, { to_status_id: S('on_hold').id, on_hold_reason_id: reasons[0].id });
  check('on hold with reason works', hold.status < 300 && hold.body.on_hold_reason_id === reasons[0].id, hold);
  const back = await api('POST', `/tasks/${t1.id}/transition`, emp, { to_status_id: S('in_progress').id });
  check('resume clears hold reason', back.status < 300 && back.body.on_hold_reason_id === null, back.body && back.body.on_hold_reason_id);

  // --- dependencies / blockers
  const blocker = await mkTask('blocker task');
  const blocked = await mkTask('blocked task');
  const dep = await api('POST', `/tasks/${blocked.id}/dependencies`, mgr, { depends_on_task_id: blocker.id, type: 'blocks' });
  check('add dependency', dep.status < 300, dep);
  const list = await api('GET', `/tasks?q=blocked task&limit=5`, mgr);
  const item = list.body.items.find((i) => i.id === blocked.id);
  check('task list carries blocked_by / open_blocker_count', item && item.open_blocker_count === 1 && item.blocked_by[0].title === 'blocker task', item && item.blocked_by);
  const selfDep = await api('POST', `/tasks/${blocked.id}/dependencies`, mgr, { depends_on_task_id: blocked.id, type: 'blocks' });
  check('self dependency rejected', selfDep.status === 400, selfDep);
  const closeBlocked = await api('POST', `/tasks/${blocked.id}/transition`, mgr, { to_status_id: S('done').id });
  check('closing a blocked task succeeds with a warning', closeBlocked.status < 300 && closeBlocked.body.warnings && closeBlocked.body.warnings.open_blockers.length === 1, closeBlocked);

  // --- subtask rule
  const parent = await mkTask('parent');
  const child = (await api('POST', '/tasks', mgr, { title: 'child', department_id: dev.id, parent_task_id: parent.id })).body;
  const closeParent = await api('POST', `/tasks/${parent.id}/transition`, mgr, { to_status_id: S('done').id });
  check('cannot close parent with open subtask', closeParent.status === 400, closeParent);
  await api('POST', `/tasks/${child.id}/transition`, mgr, { to_status_id: S('done').id });
  const closeParent2 = await api('POST', `/tasks/${parent.id}/transition`, mgr, { to_status_id: S('done').id });
  check('can close parent after subtask done', closeParent2.status < 300, closeParent2);

  // --- approvals
  const trs = (await api('GET', `/workflows/${wf.id}/transitions`, admin)).body;
  const tr = trs.find((t) => t.from_status_id === S('todo').id && t.to_status_id === S('cancelled').id);
  const setAppr = await api('PATCH', `/transitions/${tr.id}`, admin, { requires_approval: true });
  check('transition approval flag editable', setAppr.status < 300 && setAppr.body.requires_approval === true, setAppr);
  const ta = await mkTask('approval task');
  const pend = await api('POST', `/tasks/${ta.id}/transition`, mgr, { to_status_id: S('cancelled').id });
  check('approval-gated move creates pending step', pend.status < 300 && pend.body.pending_approval, pend);
  const dup = await api('POST', `/tasks/${ta.id}/transition`, mgr, { to_status_id: S('cancelled').id });
  check('duplicate pending approval rejected', dup.status === 400, dup);
  const dec = await api('POST', `/approval-steps/${pend.body.approval_step.id}/decide`, admin, { decision: 'approved' });
  check('admin approves step', dec.status < 300, dec);
  const afterAppr = await api('GET', `/tasks/${ta.id}`, admin);
  check('task moved after approval', afterAppr.body.status.key === 'cancelled', afterAppr.body.status);
  await api('PATCH', `/transitions/${tr.id}`, admin, { requires_approval: false });

  // --- daily cap enforcement via the job tick
  const tc = await mkTask('cap task');
  await api('POST', `/tasks/${tc.id}/transition`, emp, { to_status_id: S('in_progress').id });
  const ci = await api('POST', `/tasks/${tc.id}/clock-in`, emp);
  check('clock in for cap test', ci.status < 300, ci);
  await prisma.task.update({ where: { id: tc.id }, data: { timerStartedAt: new Date(Date.now() - 3 * 3600 * 1000) } });
  const tk = await tick();
  const capped = await prisma.task.findUnique({ where: { id: tc.id } });
  const capLogs = await prisma.timeLog.findMany({ where: { taskId: tc.id } });
  check('tick auto-pauses a timer past the 1h/day cap', capped.timerStartedAt === null && capLogs.reduce((s, l) => s + l.minutes, 0) === 60, { timer: capped.timerStartedAt, logs: capLogs.map((l) => l.minutes), tk });
  const ci2 = await api('POST', `/tasks/${tc.id}/clock-in`, emp);
  check('cannot clock in again once today\'s cap is used', ci2.status === 400, ci2);

  // --- over budget notification + multi-day budget
  const budget = await mkTask('multi-day budget', { estimate_value: 2, due_date: day(4) });
  check('multi-day budget minutes sane (>=2h)', budget.estimate_minutes >= 120, budget.estimate_minutes);
  await api('POST', `/tasks/${budget.id}/transition`, emp, { to_status_id: S('in_progress').id });
  const logBig = await api('POST', `/tasks/${budget.id}/time-logs`, mgr, { minutes: 150, note: 'big' });
  check('logging 2.5h on a 2h/day multi-day task does not trip the budget', logBig.status < 300, logBig);
  const bAfter = await api('GET', `/tasks/${budget.id}`, emp);
  check('task not over budget yet', bAfter.body.total_logged_minutes === 150 && bAfter.body.estimate_minutes > 150, { logged: bAfter.body.total_logged_minutes, budget: bAfter.body.estimate_minutes });

  // --- overdue + due soon
  const od = await mkTask('overdue one');
  await prisma.task.update({ where: { id: od.id }, data: { startDate: new Date(Date.now() - 20 * 86400000), dueDate: new Date(Date.now() - 10 * 86400000) } });
  const ds = await mkTask('due soon one', { due_date: day(1) });
  await prisma.task.update({ where: { id: ds.id }, data: { dueDate: new Date(Date.now() + 6 * 3600000) } });
  const tk2 = await tick();
  const empNotifs = (await api('GET', '/notifications', emp)).body;
  const mgrNotifs = (await api('GET', '/notifications', mgr)).body;
  check('overdue notifies assignee', empNotifs.some((n) => n.type === 'task_overdue' && n.payload.taskId === od.id), tk2.results['due-dates']);
  check('overdue notifies the manager', mgrNotifs.some((n) => n.type === 'task_overdue' && n.payload.taskId === od.id));
  check('due-soon reminder sent to assignee', empNotifs.some((n) => n.type === 'due_soon' && n.payload.taskId === ds.id));
  const tk3 = await tick();
  const empNotifs2 = (await api('GET', '/notifications', emp)).body;
  check('second tick does not re-notify', empNotifs2.filter((n) => n.type === 'task_overdue' && n.payload.taskId === od.id).length === 1);
  const odList = await api('GET', `/tasks?overdue=true&assignee_id=${empU.id}`, mgr);
  check('overdue filter returns the overdue task', odList.body.items.some((i) => i.id === od.id) && !odList.body.items.some((i) => i.id === ds.id), odList.body.items.map((i) => i.title));

  // --- custom field required before completion
  const cf = await api('POST', '/custom-fields', admin, { department_id: dev.id, key: 'client_' + RUN, label: 'Client', field_type: 'text', is_required: true });
  check('create required custom field', cf.status < 300, cf);
  const tcf = await mkTask('cf task');
  const badCf = await api('PATCH', `/tasks/${tcf.id}`, mgr, { custom_field_values: { ['client_' + RUN]: 123 } });
  check('custom field type validated', badCf.status === 400, badCf);
  const closeNoCf = await api('POST', `/tasks/${tcf.id}/transition`, mgr, { to_status_id: S('done').id });
  check('required custom field blocks completion', closeNoCf.status === 400, closeNoCf);
  await api('PATCH', `/tasks/${tcf.id}`, mgr, { custom_field_values: { ['client_' + RUN]: 'Acme' } });
  const closeCf = await api('POST', `/tasks/${tcf.id}/transition`, mgr, { to_status_id: S('done').id });
  check('completion succeeds once the field is filled', closeCf.status < 300, closeCf);
  await api('DELETE', `/custom-fields/${cf.body.id}`, admin);

  // --- bulk
  const b1 = await mkTask('bulk 1'); const b2 = await mkTask('bulk 2');
  const bulk = await api('POST', '/tasks/bulk', mgr, { ids: [b1.id, b2.id], action: 'transition', status_id: S('in_progress').id });
  check('bulk transition', bulk.status < 300 && bulk.body.succeeded === 2, bulk);

  // --- reports & scorecards
  const prev = await api('POST', '/reports/preview', admin, { config: { metrics: ['task_counts_by_status', 'overdue_count', 'over_budget_count'], dimensions: [], date_range: { preset: 'this_month' }, chart_type: 'bar', filters: {} } });
  check('report preview runs', prev.status < 300 && Array.isArray(prev.body), prev);
  const statusRows = prev.body.find((r) => r.metric === 'task_counts_by_status').rows;
  check('status counts reflect live data', statusRows.length > 0);
  const sc = await api('GET', `/scorecards/users/${empU.id}?start=${day(-30)}&end=${day(1)}`, mgr);
  check('scorecard computes', sc.status === 200 && typeof sc.body.overall_score === 'number', sc);
  const lb = await api('GET', `/scorecards/leaderboard?department_id=${dev.id}&start=${day(-30)}&end=${day(1)}`, emp);
  check('leaderboard visible to employees', lb.status === 200 && lb.body.length > 0, lb);

  // --- team dashboard (mobile)
  const team = await api('GET', '/dashboards/team', mgr);
  check('team dashboard (manager) works', team.status === 200 && team.body.scope === 'manager', team);

  console.log(out.join('\n'));
  console.log(`\n${pass} passed, ${fail} failed`);
  await prisma.$disconnect();
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error(out.join('\n')); console.error('CRASH', e); await prisma.$disconnect(); process.exit(2); });
