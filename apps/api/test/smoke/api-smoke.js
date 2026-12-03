// Smoke/regression test — run ONLY against a throwaway local database (never production):
//   API_BASE_URL=http://localhost:3100/api/v1 node test/smoke/api-smoke.js
// It creates users/tasks with unique per-run emails and expects the standard seed data.
const BASE = process.env.API_BASE_URL || 'http://localhost:3100/api/v1';
const RUN = Date.now().toString(36);
let pass = 0, fail = 0;
const results = [];
function check(name, cond, extra) {
  if (cond) { pass++; results.push('  PASS ' + name); }
  else { fail++; results.push('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra).slice(0, 300) : '')); }
}

async function api(method, path, token, body, raw) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (raw) return res;
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
}
async function login(email) {
  const r = await api('POST', '/auth/dev', null, { token: email });
  if (r.status >= 300) throw new Error('login failed ' + email + ' ' + JSON.stringify(r.body));
  return r.body.access_token;
}
const iso = (d) => d.toISOString();
const day = (n) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + n); return d; };

(async () => {
  const admin = await login('sujeeth.k@econz.net');
  const me = (await api('GET', '/me', admin)).body;
  check('admin /me', me && me.email === 'sujeeth.k@econz.net');

  const depts = (await api('GET', '/departments', admin)).body;
  const dev = depts.find((d) => d.slug === 'development');
  const sales = depts.find((d) => d.slug === 'sales');
  const roles = (await api('GET', '/roles', admin)).body;
  const roleId = (n) => roles.find((r) => r.name === n).id;

  // --- users
  const mk = async (email, name, deptId, role) => {
    const r = await api('POST', '/users', admin, { email, full_name: name, primary_department_id: deptId, work_country: 'India', work_state: 'Karnataka', role_ids: [roleId(role)] });
    return r;
  };
  const mgrU = await mk(`itest.mgr.${RUN}@econz.net`, 'IT Manager', dev.id, 'Manager');
  check('invite manager', mgrU.status === 201 || mgrU.status === 200 || mgrU.status === 201, mgrU);
  const dup = await mk(`ITEST.mgr.${RUN}@econz.net`, 'Dup', dev.id, 'Manager');
  check('duplicate email (case-insens.) -> 409', dup.status === 409, dup);
  const empU = await api('POST', '/users', admin, { email: `itest.emp.${RUN}@econz.net`, full_name: 'IT Employee', primary_department_id: dev.id, work_country: 'India', work_state: 'Karnataka', manager_id: mgrU.body.id });
  check('invite employee (default role)', empU.status < 300, empU);
  const emp2U = await mk(`itest.emp2.${RUN}@econz.net`, 'IT Employee2', dev.id, 'Employee');
  const salesEmp = await mk(`itest.sales.${RUN}@econz.net`, 'IT Sales', sales.id, 'Employee');
  const mgmtU = await mk(`itest.mgmt.${RUN}@econz.net`, 'IT Management', dev.id, 'Management');
  const selfMgr = await api('PATCH', `/users/${empU.body.id}`, admin, { manager_id: empU.body.id });
  check('self-manager rejected', selfMgr.status === 400, selfMgr);
  const cycle = await api('PATCH', `/users/${mgrU.body.id}`, admin, { manager_id: empU.body.id });
  check('circular reporting rejected', cycle.status === 400, cycle);
  const cleanup = await api('DELETE', '/users/cleanup/all-non-admin', admin);
  check('dangerous cleanup endpoint is gone (no mass delete)', cleanup.status === 404 || cleanup.status === 400 || (cleanup.status === 200 && false), cleanup);
  const stillThere = (await api('GET', '/users', admin)).body.length;
  check('users still exist after cleanup attempt', stillThere >= 6, stillThere);

  const mgr = await login(`itest.mgr.${RUN}@econz.net`);
  const emp = await login(`itest.emp.${RUN}@econz.net`);
  const emp2 = await login(`itest.emp2.${RUN}@econz.net`);
  const sal = await login(`itest.sales.${RUN}@econz.net`);
  const mgmt = await login(`itest.mgmt.${RUN}@econz.net`);
  const mgmtMe = (await api('GET', '/me', mgmt)).body;
  check('management has no task.delete', !mgmtMe.permissions.includes('task.delete'));

  // --- task create / reported bug
  const empId = empU.body.id;
  let t = await api('POST', '/tasks', mgr, { title: 'Date edit bug', department_id: dev.id, assignee_id: empId, start_date: iso(day(1)), due_date: iso(day(5)), estimate_value: 6, estimate_unit: 'hours' });
  check('manager creates task', t.status < 300, t);
  const taskId = t.body.id;
  check('estimate_minutes = 6h x 5 weekdays-ish (>=360)', t.body.estimate_minutes >= 360, t.body.estimate_minutes);
  // simulate an old task whose start date is already in the past
  const upStart = await api('PATCH', `/tasks/${taskId}`, mgr, { start_date: iso(day(-10)), due_date: iso(day(-3)) });
  check('can edit schedule into the past when deliberately changed', upStart.status < 300, upStart);
  const upDue = await api('PATCH', `/tasks/${taskId}`, mgr, { start_date: iso(day(-10)), due_date: iso(day(7)) });
  check('REPORTED BUG: editing end date with unchanged past start date works', upDue.status < 300, upDue);
  const bad = await api('PATCH', `/tasks/${taskId}`, mgr, { due_date: iso(day(-20)) });
  check('due before start still rejected', bad.status === 400, bad);
  const upStr = await api('PATCH', `/tasks/${taskId}`, mgr, { due_date: '2030-01-01' });
  check('date-only strings accepted', upStr.status < 300, upStr);

  // employee must supply schedule on create
  const empNoDates = await api('POST', '/tasks', emp, { title: 'no dates', department_id: dev.id });
  check('employee create without dates -> 400', empNoDates.status === 400, empNoDates);
  const empOk = await api('POST', '/tasks', emp, { title: 'emp own', department_id: dev.id, assignee_id: empId, start_date: iso(day(0)), due_date: iso(day(2)), estimate_value: 4, estimate_unit: 'hours' });
  check('employee creates own task (start today)', empOk.status < 300, empOk);
  const empOther = await api('POST', '/tasks', emp, { title: 'for other', department_id: dev.id, assignee_id: emp2U.body.id, start_date: iso(day(0)), due_date: iso(day(2)), estimate_value: 4 });
  check('employee cannot create for someone else', empOther.status === 403, empOther);
  const recentStart = await api('POST', '/tasks', mgr, { title: 'recent start', department_id: dev.id, start_date: iso(day(-2)), due_date: iso(day(2)) });
  check('start up to two weeks back is allowed', recentStart.status === 201, recentStart);
  const pastStart = await api('POST', '/tasks', mgr, { title: 'past start', department_id: dev.id, start_date: iso(day(-30)), due_date: iso(day(2)) });
  check('start more than two weeks back needs a request', pastStart.status === 400, pastStart);
  const subtask = await api('POST', '/tasks', emp, { title: 'sub', department_id: dev.id, parent_task_id: empOk.body.id });
  check('employee can add subtask with only a title (inherits parent schedule)', subtask.status < 300 && subtask.body.start_date, subtask);

  // --- cross-dept scope
  const salGet = await api('GET', `/tasks/${taskId}`, sal);
  check('sales employee cannot read dev task', salGet.status === 403, salGet.status);
  const mgmtAssign = await api('POST', `/tasks/${taskId}/assign`, mgmt, { assignee_id: null });
  check('management (read-only) cannot assign', mgmtAssign.status === 403, mgmtAssign);
  const mgmtGet = await api('GET', `/tasks/${taskId}`, mgmt);
  check('management can read', mgmtGet.status === 200, mgmtGet.status);

  // --- pagination (keyset)
  const ids = [];
  for (let i = 0; i < 27; i++) {
    const r = await api('POST', '/tasks', mgr, { title: 'page task ' + RUN + ' ' + i, department_id: dev.id, start_date: iso(day(1)), due_date: i % 5 === 0 ? undefined : iso(day(2 + (i % 7))) });
    ids.push(r.body.id);
  }
  for (const sort of ['-created_at', 'due_date', '-due_date', 'title']) {
    const seen = new Set(); let cursor; let pages = 0; let total = 0;
    do {
      const q = `/tasks?limit=10&sort=${sort}${cursor ? '&cursor=' + cursor : ''}&q=page task ${RUN}`;
      const r = await api('GET', q, mgr);
      if (r.status !== 200) { check('paginate ' + sort, false, r); break; }
      for (const it of r.body.items) { seen.add(it.id); total++; }
      cursor = r.body.next_cursor; pages++;
    } while (cursor && pages < 10);
    check(`pagination ${sort}: 27 unique rows, no dup/skip`, seen.size === 27 && total === 27, { unique: seen.size, total, pages });
  }

  // --- workflow: employee review gate
  const wf = (await api('GET', '/workflows', admin)).body[0];
  const statuses = (await api('GET', `/workflows/${wf.id}/statuses`, admin)).body;
  const S = (k) => statuses.find((s) => s.key === k);
  const inprog = S('in_progress'), review = S('in_review'), done = S('done'), todo = S('todo'), hold = S('on_hold');
  check('review status flagged', review.is_review_status === true, review);
  const work = await api('POST', '/tasks', emp, { title: 'work item', department_id: dev.id, assignee_id: empId, start_date: iso(day(0)), due_date: iso(day(3)), estimate_value: 6, estimate_unit: 'hours' });
  const wid = work.body.id;
  const toIp = await api('POST', `/tasks/${wid}/transition`, emp, { to_status_id: inprog.id });
  check('employee moves own task to In Progress', toIp.status < 300, toIp);
  const emp2Move = await api('POST', `/tasks/${wid}/transition`, emp2, { to_status_id: done.id });
  check("other employee can't move someone else's task", emp2Move.status === 403, emp2Move);
  // Work somebody else assigned goes through review; a purely self-created task can be completed directly.
  const gate = (await api('POST', '/tasks', mgr, { title: 'gate task', department_id: dev.id, assignee_id: empId, start_date: iso(day(0)), due_date: iso(day(3)), estimate_value: 2 })).body;
  await api('POST', `/tasks/${gate.id}/transition`, emp, { to_status_id: inprog.id });
  const gate2 = (await api('POST', '/tasks', mgr, { title: 'direct complete task', department_id: dev.id, assignee_id: empId, start_date: iso(day(0)), due_date: iso(day(3)), estimate_value: 2 })).body;
  await api('POST', `/tasks/${gate2.id}/transition`, emp, { to_status_id: inprog.id });
  const gateDone = await api('POST', `/tasks/${gate2.id}/transition`, emp, { to_status_id: done.id });
  check('employee can complete a task assigned by someone else directly', gateDone.status < 300, gateDone);
  const gateReview = await api('POST', `/tasks/${gate.id}/transition`, emp, { to_status_id: review.id });
  check('employee can also send it for review', gateReview.status < 300, gateReview);
  const gateEmpApprove = await api('POST', `/tasks/${gate.id}/review-action`, emp, { action: 'approve' });
  check('assignee cannot approve their own work', gateEmpApprove.status === 403, gateEmpApprove);
  const gateApprove = await api('POST', `/tasks/${gate.id}/review-action`, mgr, { action: 'approve' });
  check('the assigner approves it -> Completed', gateApprove.status < 300 && gateApprove.body.status.category === 'done', gateApprove);
  const own = (await api('POST', '/tasks', emp, { title: 'own task', department_id: dev.id, assignee_id: empId, start_date: iso(day(0)), due_date: iso(day(2)), estimate_value: 2 })).body;
  await api('POST', `/tasks/${own.id}/transition`, emp, { to_status_id: inprog.id });
  const ownDone = await api('POST', `/tasks/${own.id}/transition`, emp, { to_status_id: done.id });
  check('employee can complete their own self-created task directly', ownDone.status < 300, ownDone);
  const holdNoReason = await api('POST', `/tasks/${wid}/transition`, emp, { to_status_id: hold.id });
  check('on hold without reason -> 400', holdNoReason.status === 400, holdNoReason);

  // --- timer rules
  const ci = await api('POST', `/tasks/${wid}/clock-in`, emp);
  check('clock in', ci.status < 300 && ci.body.timer_started_at, ci);
  const work2 = await api('POST', '/tasks', emp, { title: 'work item 2', department_id: dev.id, assignee_id: empId, start_date: iso(day(0)), due_date: iso(day(3)), estimate_value: 6, estimate_unit: 'hours' });
  await api('POST', `/tasks/${work2.body.id}/transition`, emp, { to_status_id: inprog.id });
  const ci2 = await api('POST', `/tasks/${work2.body.id}/clock-in`, emp);
  check('second simultaneous timer rejected', ci2.status === 400, ci2);
  const co = await api('POST', `/tasks/${wid}/clock-out`, emp);
  check('clock out ok', co.status < 300 && !co.body.timer_started_at, co);
  await api('POST', `/tasks/${wid}/clock-in`, emp);

  // submit for review -> manager approves
  const toRev = await api('POST', `/tasks/${wid}/transition`, emp, { to_status_id: review.id });
  check('employee submits for review', toRev.status < 300, toRev);
  const empApprove = await api('POST', `/tasks/${wid}/review-action`, emp, { action: 'approve' });
  check('employee cannot approve', empApprove.status === 403, empApprove);
  const noComment = await api('POST', `/tasks/${wid}/review-action`, mgr, { action: 'request_changes' });
  check('request_changes needs comment', noComment.status === 400, noComment);
  const chg = await api('POST', `/tasks/${wid}/review-action`, mgr, { action: 'request_changes', comment: 'please fix X' });
  check('manager requests changes -> todo', chg.status < 300 && chg.body.status.key === 'todo', chg);
  await api('POST', `/tasks/${wid}/transition`, emp, { to_status_id: inprog.id });
  await api('POST', `/tasks/${wid}/transition`, emp, { to_status_id: review.id });
  const appr = await api('POST', `/tasks/${wid}/review-action`, mgr, { action: 'approve', comment: 'good' });
  check('manager approves -> done', appr.status < 300 && appr.body.status.key === 'done', appr);

  // --- comments with author, activity with actor, notifications
  const cm = await api('POST', `/tasks/${wid}/comments`, mgr, { body: '<p>hello</p>' });
  check('comment returns author', cm.status < 300 && cm.body.author && cm.body.author.full_name === 'IT Manager', cm);
  const cl = await api('GET', `/tasks/${wid}/comments`, emp);
  check('comment list has author', cl.body.length === 1 && cl.body[0].author.full_name, cl.body);
  const act = await api('GET', `/tasks/${wid}/activity`, emp);
  check('activity has actor name', act.body.length > 0 && act.body.some((a) => a.actor && a.actor.full_name), act.body.slice(0, 2));
  const notifs = (await api('GET', '/notifications', emp)).body;
  const types = notifs.map((n) => n.type + ':' + n.payload.taskId);
  check('notifications are in_app only, no duplicates per event', new Set(notifs.map((n) => n.id)).size === notifs.length && notifs.every((n) => n.channel === 'in_app'), notifs.map((n) => n.channel));

  // --- timesheet scoping
  const ts = await api('GET', '/tasks/timesheet', mgr);
  check('timesheet works for manager', ts.status === 200 && Array.isArray(ts.body), ts.status);
  const tsSalesLeak = await api('GET', `/tasks/timesheet?department_id=${sales.id}`, mgr);
  check('manager cannot read another department timesheet', tsSalesLeak.status === 403, tsSalesLeak.status);
  const tsAll = (await api('GET', '/tasks/timesheet', mgr)).body;
  check('timesheet contains only own-dept tasks', tsAll.every((r) => r.department_id === dev.id), tsAll.filter((r) => r.department_id !== dev.id).length);

  // --- estimate lock via PATCH
  const e1 = await api('PATCH', `/tasks/${wid}`, emp2, { estimate_value: 1 });
  check('other employee cannot PATCH estimate', e1.status === 403, e1);

  // --- time logs
  const tl = await api('POST', `/tasks/${wid}/time-logs`, emp, { minutes: 30, note: 'x' });
  check('employee cannot add time directly', tl.status === 403, tl);
  const tr = await api('POST', `/tasks/${wid}/time-requests`, emp, { minutes: 45, note: 'offline research' });
  check('employee sends a time request', tr.status < 300, tr);
  const tr2 = await api('POST', `/tasks/${wid}/time-requests`, emp2, { minutes: 30, note: 'not mine' });
  check('non-assignee cannot request time', tr2.status === 403, tr2);
  const pendMine = await api('GET', '/tasks/time-requests/pending', mgr);
  check('manager sees the request in the inbox', pendMine.body.some((r) => r.id === tr.body.id), pendMine.body.length);
  const declineNoNote = await api('POST', `/tasks/time-requests/${tr.body.id}/decide`, mgr, { decision: 'rejected' });
  check('decline needs a reason', declineNoNote.status === 400, declineNoNote);
  const empDecide = await api('POST', `/tasks/time-requests/${tr.body.id}/decide`, emp, { decision: 'approved' });
  check('employee cannot approve their own request', empDecide.status === 403, empDecide);
  const approveT = await api('POST', `/tasks/time-requests/${tr.body.id}/decide`, mgr, { decision: 'approved' });
  const afterLogs = await api('GET', `/tasks/${wid}/time-logs`, mgr);
  check('approval adds the hours to the task', approveT.status < 300 && afterLogs.body.some((l) => l.minutes === 45 && l.user_id === empId), afterLogs.body);
  const mgrLog = await api('POST', `/tasks/${wid}/time-logs`, mgr, { minutes: 30, note: 'manager added' });
  check('manager can add time directly', mgrLog.status < 300, mgrLog);
  const tl3 = await api('POST', `/tasks/${wid}/time-logs`, mgr, { minutes: 30, logged_at: iso(day(5)) });
  check('future log date rejected', tl3.status === 400, tl3);
  const editByEmp = await api('PATCH', `/tasks/${wid}/time-logs/${mgrLog.body.id}`, emp, { minutes: 10 });
  check('employee cannot edit time entries', editByEmp.status === 403, editByEmp);

  // --- archived listing for employee
  const arch = await api('POST', `/tasks/${empOk.body.id}/archive`, emp);
  check('employee cannot archive directly', arch.status === 403, arch);
  const rq = await api('POST', `/tasks/${empOk.body.id}/action-requests`, emp, { action_type: 'archive', reason: 'x' });
  check('employee requests archive', rq.status < 300, rq);
  const pend = await api('GET', '/tasks/action-requests/pending', emp2);
  check('other employee does not see pending requests', pend.body.length === 0, pend.body.length);
  const pendMgr = await api('GET', '/tasks/action-requests/pending', mgr);
  check('manager sees pending request', pendMgr.body.length === 1, pendMgr.body.length);
  const dec = await api('POST', `/tasks/action-requests/${rq.body.id}/decide`, mgr, { decision: 'approved' });
  check('manager approves archive', dec.status < 300, dec);
  const archived = await api('GET', '/tasks/archived', mgr);
  check('archived list contains it (parent with subtask)', archived.body.some((x) => x.id === empOk.body.id), archived.body.length);

  // --- workflow admin
  const nw = await api('POST', '/workflows', admin, { name: 'ITest WF' });
  check('new workflow seeded with statuses', nw.status < 300, nw);
  const nwSt = (await api('GET', `/workflows/${nw.body.id}/statuses`, admin)).body;
  const nwTr = (await api('GET', `/workflows/${nw.body.id}/transitions`, admin)).body;
  check('new workflow has statuses + transitions', nwSt.length === 7 && nwTr.length > 10, { s: nwSt.length, t: nwTr.length });
  const flag = await api('PATCH', `/statuses/${nwSt[0].id}`, admin, { requires_hold_reason: true });
  check('status flags editable', flag.status < 300 && flag.body.requires_hold_reason === true, flag);

  // --- role safety
  const delAdmin = await api('DELETE', `/roles/${roleId('Admin')}`, admin);
  check('cannot delete Admin role', delAdmin.status === 400, delAdmin);
  // --- a person can hold every role at once
  const multi = await mk(`itest.multi.${RUN}@econz.net`, 'IT Multi', dev.id, 'Employee');
  for (const rn of ['Manager', 'Head', 'Management', 'Admin']) {
    await api('POST', `/users/${multi.body.id}/roles`, admin, { role_id: roleId(rn), department_id: dev.id });
  }
  const multiUser = (await api('GET', `/users/${multi.body.id}`, admin)).body;
  const heldRoles = (multiUser.roles ?? []).map((r) => r.name).sort();
  check('roles stack along the ladder: Admin replaces Management and keeps Employee', heldRoles.includes('Admin') && heldRoles.includes('Employee') && !heldRoles.includes('Management'), heldRoles);

  // --- holidays: auto-synced Bangalore calendar, extra leaves, working-day maths
  const org = await api('GET', '/holiday-calendars/org', emp);
  check('any user can read the org holiday list', org.status === 200 && Array.isArray(org.body), org.status);
  const empSync = await api('POST', '/holiday-calendars/sync', emp);
  check('employee cannot trigger a holiday sync', empSync.status === 403, empSync.status);
  const sync = await api('POST', '/holiday-calendars/sync', admin);
  check('admin sync ok', sync.status < 300, sync.body);
  const cals = (await api('GET', '/holiday-calendars', admin)).body;
  const blr = cals.find((c) => c.country === 'India' && c.state === 'Karnataka');
  check('Bangalore (Karnataka, India) calendar exists', !!blr, cals.map((c) => c.state));
  check('Republic Day is in it', blr && blr.holidays.some((h) => String(h.date).slice(5, 10) === '01-26'), blr && blr.holidays.length);
  const leaveDate = '2031-03-12';
  const addLeave = await api('POST', `/holiday-calendars/${blr.id}/holidays`, admin, { date: leaveDate, name: 'IT extra leave' });
  check('admin adds an extra leave', addLeave.status < 300, addLeave.body);
  const dupLeave = await api('POST', `/holiday-calendars/${blr.id}/holidays`, admin, { date: leaveDate, name: 'again' });
  check('duplicate leave on the same day rejected', dupLeave.status === 409, dupLeave.status);
  // Mon 2031-03-10 .. Fri 2031-03-14 is 5 working days; the leave on Wed makes it 4 -> 4 x 2h = 8h.
  const holTask = (await api('POST', '/tasks', mgr, { title: 'holiday maths', department_id: dev.id, assignee_id: empId, start_date: '2031-03-10T00:00:00.000Z', due_date: '2031-03-14T00:00:00.000Z', estimate_value: 2, estimate_unit: 'hours' })).body;
  const holGet = (await api('GET', `/tasks/${holTask.id}`, mgr)).body;
  check('estimate budget skips weekends and holidays (4 days x 2h = 480m)', holGet.estimate_minutes === 480, holGet.estimate_minutes);
  const rmLeave = await api('DELETE', `/holiday-calendars/${blr.id}/holidays/${addLeave.body.id}`, admin);
  check('admin removes the extra leave', rmLeave.status < 300, rmLeave.status);
  const holGet2 = (await api('GET', `/tasks/${holTask.id}`, mgr)).body;
  check('budget returns to 5 working days (600m) once the leave is removed', holGet2.estimate_minutes === 600, holGet2.estimate_minutes);

  // --- everyone keeps Employee; several departments per person
  const multiRoles = (await api('GET', `/users/${multi.body.id}`, admin)).body.roles.map((r) => r.name);
  check('Employee role is kept when other roles are added', multiRoles.includes('Employee'), multiRoles);
  const rmEmp = await api('DELETE', `/users/${multi.body.id}/roles/${roleId('Employee')}`, admin);
  check('Employee role cannot be removed from a person', rmEmp.status === 400, rmEmp.status);
  const twoDepts = await api('PATCH', `/users/${mgrU.body.id}`, admin, { department_ids: [sales.id] });
  check('a user can be linked to a second department', twoDepts.status < 300 && (twoDepts.body.department_ids ?? []).includes(sales.id), twoDepts.body);
  const mgrTok = await login(`itest.mgr.${RUN}@econz.net`);
  const mgrMe = (await api('GET', '/me', mgrTok)).body;
  const salesTasks = await api('GET', `/tasks?department_id=${sales.id}`, mgrTok);
  check('the manager can now see the second department', salesTasks.status === 200, salesTasks.status);
  const noEmpUser = await api('POST', '/users', admin, { email: `itest.noemp.${RUN}@econz.net`, full_name: 'IT NoEmp', primary_department_id: dev.id, work_country: 'India', work_state: 'Karnataka', role_ids: [roleId('Manager')] });
  const noEmpRoles = (noEmpUser.body.roles ?? []).map((r) => r.name).sort();
  check('inviting with Manager also gives Employee', noEmpRoles.join(',') === 'Employee,Manager', noEmpRoles);

  await api('POST', `/users/${mgrU.body.id}/roles`, admin, { role_id: roleId('Manager'), department_id: sales.id });
  const autoEmp = await api('POST', '/users', admin, { email: `itest.auto.${RUN}@econz.net`, full_name: 'IT Auto', primary_department_id: sales.id, work_country: 'India', work_state: 'Karnataka' });
  check('a user with no manager gets the department manager automatically', autoEmp.status < 300 && !!autoEmp.body.manager_id && autoEmp.body.manager_is_auto === true, autoEmp.body);

  // --- SLA
  const mkPol = await api('POST', '/sla-policies', admin, { name: 'IT policy ' + RUN, response_time_minutes: 240, resolution_time_minutes: 540 * 3 });
  check('admin creates an SLA policy', mkPol.status < 300, mkPol.body);
  const slaSummary = await api('GET', '/sla-policies/summary', admin);
  const slaList = await api('GET', '/sla-policies?include_inactive=true', admin);
  check('SLA summary loads and starter policies exist', slaSummary.status === 200 && slaList.body.length > 0 && typeof slaSummary.body.totals.tracked === 'number', slaSummary.body);
  const slaTask = (await api('POST', '/tasks', mgr, { title: 'sla task', department_id: dev.id, assignee_id: empId, start_date: iso(day(0)), due_date: iso(day(3)), estimate_value: 2 })).body;
  const slaGet = (await api('GET', `/tasks/${slaTask.id}`, mgr)).body;
  check('a new task is matched to an SLA policy automatically', slaGet.sla && slaGet.sla.resolution && slaGet.sla.resolution.target_minutes > 0, slaGet.sla);
  const empSlaCreate = await api('POST', '/sla-policies', emp, { name: 'x', response_time_minutes: 60, resolution_time_minutes: 120 });
  check('employee cannot create SLA policies', empSlaCreate.status === 403, empSlaCreate.status);

  // --- bug reports: open vs fixed
  await api('POST', '/bug-reports', emp, { description: 'itest bug report ' + RUN });
  const bugs = (await api('GET', '/bug-reports', admin)).body;
  const mine = bugs.find((b) => (b.description || '').includes('itest bug report ' + RUN));
  check('bug report starts open', mine && mine.is_resolved === false, mine);
  const fixed = await api('PATCH', `/bug-reports/${mine.id}/resolve`, admin, { resolved: true });
  const bugs2 = (await api('GET', '/bug-reports', admin)).body;
  check('admin marks a bug as fixed', fixed.status < 300 && bugs2.find((b) => b.id === mine.id).is_resolved === true, fixed.body);
  const empFix = await api('PATCH', `/bug-reports/${mine.id}/resolve`, emp, { resolved: false });
  check('employee cannot change a bug report', empFix.status === 403, empFix.status);

  // --- per-department roles, several heads, extra/blocked access, suspension
  const access = await api('GET', `/users/${mgrU.body.id}/access`, admin);
  const devRow = access.body.departments.find((d) => d.department_id === dev.id);
  const salesRow = access.body.departments.find((d) => d.department_id === sales.id);
  check('access panel lists each department with its own roles', devRow && salesRow && devRow.roles.some((r) => r.name === 'Manager') && salesRow.roles.some((r) => r.name === 'Manager'), access.body.departments);
  const headDev = await api('PUT', `/users/${multi.body.id}/head/${dev.id}`, admin);
  const headSales = await api('PUT', `/users/${multi.body.id}/head/${sales.id}`, admin);
  const depList = (await api('GET', '/departments', admin)).body;
  check('one person can head two departments', headDev.status < 300 && headSales.status < 300 && depList.find((d) => d.id === dev.id).head_user_id === multi.body.id && depList.find((d) => d.id === sales.id).head_user_id === multi.body.id, [headDev.status, headSales.status]);
  const roleOnlyDev = await api('DELETE', `/users/${mgrU.body.id}/roles/${roleId('Manager')}?department_id=${sales.id}`, admin);
  const access2 = (await api('GET', `/users/${mgrU.body.id}/access`, admin)).body;
  check('removing a role in one department keeps it in the other', roleOnlyDev.status < 300 && access2.departments.find((d) => d.department_id === dev.id).roles.some((r) => r.name === 'Manager') && !access2.departments.find((d) => d.department_id === sales.id).roles.some((r) => r.name === 'Manager'), access2.departments);
  const grant = await api('PUT', `/users/${emp2U.body.id}/permission-overrides`, admin, { permission_key: 'sla.manage', effect: 'grant' });
  const emp2b = await login(`itest.emp2.${RUN}@econz.net`);
  const emp2Sla = await api('POST', '/sla-policies', emp2b, { name: 'granted ' + RUN, response_time_minutes: 60, resolution_time_minutes: 120 });
  check('a granted permission works for that one person', grant.status < 300 && emp2Sla.status < 300, emp2Sla.body);
  const deny = await api('PUT', `/users/${emp2U.body.id}/permission-overrides`, admin, { permission_key: 'sla.manage', effect: 'deny' });
  const emp2c = await login(`itest.emp2.${RUN}@econz.net`);
  const emp2Sla2 = await api('POST', '/sla-policies', emp2c, { name: 'blocked ' + RUN, response_time_minutes: 60, resolution_time_minutes: 120 });
  check('a blocked permission is refused', deny.status < 300 && emp2Sla2.status === 403, emp2Sla2.status);
  await api('DELETE', `/users/${emp2U.body.id}/permission-overrides/sla.manage`, admin);
  const susp = await api('POST', `/users/${emp2U.body.id}/suspend`, admin, { reason: 'itest' });
  const suspendedCall = await api('GET', '/me', emp2c);
  const suspendedLogin = await api('POST', '/auth/dev', null, { token: `itest.emp2.${RUN}@econz.net` });
  check('suspended user is locked out', susp.status < 300 && suspendedCall.status === 401 && suspendedLogin.status === 401, [susp.status, suspendedCall.status, suspendedLogin.status]);
  const restore = await api('POST', `/users/${emp2U.body.id}/restore-access`, admin);
  const restoredLogin = await api('POST', '/auth/dev', null, { token: `itest.emp2.${RUN}@econz.net` });
  check('restoring access lets them back in', restore.status < 300 && restoredLogin.status < 300, restoredLogin.status);
  const selfSuspend = await api('POST', `/users/${me.id}/suspend`, admin, {});
  check('an admin cannot suspend themselves', selfSuspend.status === 400, selfSuspend.status);

  // --- On Hold: pauses the timer/SLA and is never overdue
  const reasons = (await api('GET', '/on-hold-reasons', admin)).body;
  const holdTask = (await api('POST', '/tasks', mgr, { title: 'hold task', department_id: dev.id, assignee_id: empId, start_date: iso(day(0)), due_date: iso(day(3)), estimate_value: 2 })).body;
  await api('POST', `/tasks/${holdTask.id}/transition`, emp, { to_status_id: inprog.id });
  const toHold = await api('POST', `/tasks/${holdTask.id}/transition`, emp, { to_status_id: hold.id, on_hold_reason_id: reasons.find((r) => r.is_active).id, on_hold_note: 'the client' });
  const held = (await api('GET', `/tasks/${holdTask.id}`, mgr)).body;
  check('on hold records since + waiting on', toHold.status < 300 && !!held.on_hold_since && held.on_hold_waiting_on === 'the client', held.on_hold_since);
  check('the SLA clock is paused while on hold', held.sla && held.sla.resolution.status === 'paused', held.sla);
  check('a held task is not overdue', held.is_overdue !== true, held.is_overdue);
  const resumed = await api('POST', `/tasks/${holdTask.id}/transition`, emp, { to_status_id: inprog.id });
  const afterHold = (await api("GET", `/tasks/${holdTask.id}`, mgr)).body;
  check('resuming clears the hold', resumed.status < 300 && afterHold.on_hold_since === null, afterHold.on_hold_since);

  // --- the role ladder
  const lad = await mk(`itest.ladder.${RUN}@econz.net`, 'IT Ladder', dev.id, 'Manager');
  const ladId = lad.body.id;
  await api('POST', `/users/${ladId}/roles`, admin, { role_id: roleId('Head'), department_id: dev.id });
  const ladRoles = (await api('GET', `/users/${ladId}/access`, admin)).body.departments.find((d) => d.department_id === dev.id).roles.map((r) => r.name).sort();
  check('Head of Department supersedes Manager in the same department', ladRoles.includes('Head') && !ladRoles.includes('Manager'), ladRoles);
  const toMgmt = await api('POST', `/users/${ladId}/roles`, admin, { role_id: roleId('Management') });
  const ladAfter = (await api('GET', `/users/${ladId}/access`, admin)).body;
  check('Management replaces Manager/Head and holds no department head position', toMgmt.status < 300 && ladAfter.org_roles.some((r) => r.name === 'Management') && !ladAfter.departments.some((d) => d.is_head || d.roles.some((r) => r.name === 'Head' || r.name === 'Manager')), ladAfter);
  const mgmtMgr = await api('POST', `/users/${ladId}/roles`, admin, { role_id: roleId('Manager'), department_id: dev.id });
  check('a Management user cannot also be made Manager', mgmtMgr.status === 400, mgmtMgr.status);
  const adminOnMgmt = await api('POST', `/users/${multi.body.id}/roles`, admin, { role_id: roleId('Management') });
  check('Management cannot be added on top of Admin', adminOnMgmt.status === 400, adminOnMgmt.status);

  const mvU = await mk(`itest.move.${RUN}@econz.net`, 'IT Mover', dev.id, 'Employee');
  await api('PATCH', `/users/${mvU.body.id}`, admin, { primary_department_id: sales.id });
  const mvAcc = (await api('GET', `/users/${mvU.body.id}/access`, admin)).body;
  check('changing the primary department moves the person (old one is left)', mvAcc.departments.length === 1 && mvAcc.departments[0].department_id === sales.id && mvAcc.departments[0].roles.some((r) => r.name === 'Employee'), mvAcc.departments);
  const admEmp = await mk(`itest.admemp.${RUN}@econz.net`, 'IT AdminEmp', dev.id, 'Employee');
  await api('POST', `/users/${admEmp.body.id}/roles`, admin, { role_id: roleId('Admin') });
  const admAcc = (await api('GET', `/users/${admEmp.body.id}/access`, admin)).body;
  check('an Admin is also an Employee in their own department', admAcc.org_roles.some((r) => r.name === 'Admin') && admAcc.departments[0].roles.some((r) => r.name === 'Employee'), admAcc);
  const grpDays = (await api('POST', '/tasks', mgr, { title: 'group days ' + RUN, department_id: dev.id, assignee_ids: [empId, emp2U.body.id], start_date: iso(day(0)), due_date: iso(day(3)), estimate_value: 2, estimate_unit: 'hours' })).body;
  check('a group task is always day-based', grpDays.estimate_unit === 'days', grpDays.estimate_unit);
  const grpNoDates = await api('POST', '/tasks', mgr, { title: 'group nodates', department_id: dev.id, assignee_ids: [empId, emp2U.body.id] });
  check('a group task needs a date period', grpNoDates.status === 400, grpNoDates.status);

  // --- group tasks
  const empGroup = await api('POST', '/tasks', emp, { title: 'emp group', department_id: dev.id, assignee_ids: [empId, emp2U.body.id], start_date: iso(day(0)), due_date: iso(day(3)), estimate_value: 2 });
  check('an employee cannot assign a task to several people', empGroup.status === 403, empGroup.status);
  const grp = await api('POST', '/tasks', mgr, { title: 'group job ' + RUN, department_id: dev.id, assignee_ids: [empId, emp2U.body.id], start_date: iso(day(0)), due_date: iso(day(3)), estimate_value: 2 });
  check('a manager assigns one task to two people', grp.status < 300 && grp.body.is_group === true && grp.body.group && grp.body.group.total === 2, grp.body);
  const gm = grp.body.group.members;
  const empPart = gm.find((m) => m.assignee && m.assignee.id === empId);
  const emp2Part = gm.find((m) => m.assignee && m.assignee.id === emp2U.body.id);
  check('each person gets their own linked task', !!empPart && !!emp2Part && empPart.task_id !== emp2Part.task_id, gm);
  await api('POST', `/tasks/${empPart.task_id}/transition`, emp, { to_status_id: inprog.id });
  const d1 = await api('POST', `/tasks/${empPart.task_id}/transition`, emp, { to_status_id: done.id });
  const g1 = (await api('GET', `/tasks/${grp.body.id}`, mgr)).body;
  check('the group task follows its members (1 of 2 done -> In Progress)', d1.status < 300 && g1.group.done === 1 && g1.status.category === 'in_progress', [d1.status, g1.group, g1.status && g1.status.category]);
  const emp2t = await login(`itest.emp2.${RUN}@econz.net`);
  await api('POST', `/tasks/${emp2Part.task_id}/transition`, emp2t, { to_status_id: inprog.id });
  await api('POST', `/tasks/${emp2Part.task_id}/transition`, emp2t, { to_status_id: done.id });
  const g2 = (await api('GET', `/tasks/${grp.body.id}`, mgr)).body;
  check('the group task completes when everyone is done', g2.status.category === 'done', g2.status && g2.status.category);

  // --- permanent delete of a deactivated user
  const gone = await mk(`itest.gone.${RUN}@econz.net`, 'IT Gone', dev.id, 'Employee');
  const goneActive = await api('DELETE', `/users/${gone.body.id}/permanent`, admin);
  check('an active user cannot be permanently deleted', goneActive.status === 400, goneActive.status);
  await api('DELETE', `/users/${gone.body.id}`, admin);
  const goneByMgr = await api('DELETE', `/users/${gone.body.id}/permanent`, mgr);
  check('only an admin can permanently delete', goneByMgr.status === 403, goneByMgr.status);
  const gonePerm = await api('DELETE', `/users/${gone.body.id}/permanent`, admin);
  const goneList = (await api('GET', '/users?is_active=false', admin)).body;
  check('an admin permanently deletes a deactivated user', gonePerm.status < 300 && !goneList.some((u) => u.email === `itest.gone.${RUN}@econz.net`), gonePerm.body);
  const reInvite = await mk(`itest.gone.${RUN}@econz.net`, 'IT Gone Again', dev.id, 'Employee');
  check('the email can be used again afterwards', reInvite.status < 300, reInvite.status);

  const delEmp = await api('DELETE', `/roles/${roleId('Employee')}`, admin);
  check('cannot delete Employee system role', delEmp.status === 400, delEmp);
  const selfDeact = await api('DELETE', `/users/${me.id}`, admin);
  check('cannot deactivate self', selfDeact.status === 400, selfDeact);
  const stripAdmin = await api('DELETE', `/users/${me.id}/roles/${roleId('Admin')}`, admin);
  check('cannot remove own Admin role', stripAdmin.status === 400, stripAdmin);

  // --- deactivation preserves data
  const deact = await api('DELETE', `/users/${emp2U.body.id}`, admin);
  check('deactivate user ok', deact.status < 300, deact);
  const after = (await api('GET', `/users/${emp2U.body.id}`, admin)).body;
  check('user record preserved (inactive)', after && after.is_active === false, after);
  const relog = await api('POST', '/auth/dev', null, { token: `itest.emp2.${RUN}@econz.net` });
  check('deactivated user cannot sign in', relog.status === 401, relog.status);
  const assignInactive = await api('POST', `/tasks/${taskId}/assign`, mgr, { assignee_id: emp2U.body.id });
  check('cannot assign to deactivated user', assignInactive.status === 400, assignInactive);

  // --- jobs
  const tickNo = await api('POST', '/internal/jobs/tick', null, {});
  check('jobs tick requires token', tickNo.status === 403, tickNo.status);
  const tick = await fetch(BASE + '/internal/jobs/tick', { method: 'POST', headers: { 'x-jobs-token': 'local-jobs-token' } });
  const tickBody = await tick.json();
  check('jobs tick runs', tick.status === 200 && tickBody.ok, tickBody);

  // --- dashboards
  const dash = await api('GET', '/dashboards/personal', emp);
  check('personal dashboard', dash.status === 200 && Array.isArray(dash.body.open_tasks), dash.status);

  console.log(results.join('\n'));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(results.join('\n')); console.error('CRASH', e); process.exit(2); });
