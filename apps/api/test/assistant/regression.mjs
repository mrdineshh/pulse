// Runs the questions in questions.json through the real assistant and checks each answer.
// LOCAL ONLY: it needs a local API on a throw-away database with sample data (see test/smoke/README.md) and refuses to run against anything else.
//
//   node test/assistant/regression.mjs [http://localhost:3000] [--only text]
//
// Sample people it expects (created by the sample-data script): an admin (sujeeth.k@econz.net), an employee (ravi.menon@econz.net)
// and a department head (asha.rao@econz.net).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const base = (args.find((a) => a.startsWith('http')) ?? 'http://localhost:3000').replace(/\/$/, '');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) {
  console.error(`Refusing to run against ${base}: this suite only runs against a local API.`);
  process.exit(2);
}
const WHO = { admin: 'sujeeth.k@econz.net', employee: 'ravi.menon@econz.net', head: 'asha.rao@econz.net' };
const tokens = {};
async function tokenFor(role) {
  if (tokens[role]) return tokens[role];
  const r = await fetch(`${base}/api/v1/auth/dev`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: WHO[role] }) });
  if (!r.ok) throw new Error(`Could not sign in as ${role} (${r.status}). Is the sample data loaded?`);
  return (tokens[role] = (await r.json()).access_token);
}

const { cases } = JSON.parse(fs.readFileSync(path.join(here, 'questions.json'), 'utf8'));
const chosen = cases.filter((c) => !only || c.q.toLowerCase().includes(only.toLowerCase()));

async function run(c) {
  const t0 = Date.now();
  const token = await tokenFor(c.as);
  const messages = [];
  let answer = '';
  for (const turn of c.q.split(' || ')) {
    messages.push({ role: 'user', text: turn });
    const r = await fetch(`${base}/api/v1/assistant/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ messages }) });
    const j = await r.json();
    answer = j.answer ?? JSON.stringify(j);
    messages.push({ role: 'assistant', text: answer });
  }
  const problems = [];
  for (const m of c.must ?? []) if (!new RegExp(m, 'i').test(answer)) problems.push(`missing /${m}/`);
  for (const m of c.mustNot ?? []) if (new RegExp(m, 'i').test(answer)) problems.push(`contains /${m}/`);
  return { c, answer, problems, seconds: Math.round((Date.now() - t0) / 1000) };
}

let failed = 0;
const failures = [];
for (let i = 0; i < chosen.length; i += 3) {
  const batch = await Promise.all(chosen.slice(i, i + 3).map((c) => run(c).catch((e) => ({ c, answer: '', problems: [`error: ${e.message}`], seconds: 0 }))));
  for (const r of batch) {
    const ok = r.problems.length === 0;
    if (!ok) { failed++; failures.push(r); }
    console.log(`${ok ? 'PASS' : 'FAIL'} [${r.c.as}, ${r.seconds}s] ${r.c.q}${ok ? '' : `\n       ${r.problems.join('; ')}\n       answer: ${r.answer.replace(/\s+/g, ' ').slice(0, 220)}`}`);
  }
}
console.log(`\n${chosen.length - failed} of ${chosen.length} passed`);
if (failed) {
  console.log('\nFailed:\n' + failures.map((f) => ` - [${f.c.as}] ${f.c.q}`).join('\n'));
  process.exit(1);
}
