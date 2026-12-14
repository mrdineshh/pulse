// A short check to run right after a deploy, against the LIVE site. It only reads public things and never signs in or changes anything.
//
//   node test/smoke/post-deploy.mjs https://pulse.econz.cloud [https://<api-service-url>]
//
// The deeper checks (database, migrations, scheduler, AI model, email, error rate) run inside the app itself a few seconds after every start
// and show under Admin > System Health > Self-checks; a failure there raises an issue and alerts admins.
const [, , site, api] = process.argv;
if (!site) {
  console.error('Usage: node test/smoke/post-deploy.mjs <site url> [api url]');
  process.exit(2);
}
let failed = 0;
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    console.log(`PASS  ${name}  (${Date.now() - t0} ms)${detail ? '  ' + detail : ''}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}  ${e.message}`);
  }
}
const get = (url, init) => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init });

await check('the site loads', async () => {
  const r = await get(site);
  if (r.status !== 200) throw new Error(`answered ${r.status}`);
  const html = await r.text();
  if (!/<div id="root"/.test(html)) throw new Error('the page has no app root');
});
await check('the site files it points at exist', async () => {
  const html = await (await get(site)).text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]).slice(0, 4);
  if (!files.length) throw new Error('no script or style files found in the page');
  for (const f of files) {
    const r = await get(new URL(f, site));
    if (r.status !== 200) throw new Error(`${f} answered ${r.status}`);
  }
  return `${files.length} files`;
});
await check('the site passes the app\'s calls on to the API', async () => {
  // since 4 Dec 2026 the app calls its own address and the web server passes /api/... on; a broken pass-through would answer the page instead
  const r = await get(`${site}/api/v1/tasks`);
  if (r.status !== 401 || !(r.headers.get('content-type') ?? '').includes('application/json')) throw new Error(`answered ${r.status} ${r.headers.get('content-type')} instead of the API's 401`);
});
await check('the app calls its own address, not the API service directly', async () => {
  const html = await (await get(site)).text();
  const main = html.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1];
  if (!main) throw new Error('the main script was not found in the page');
  if (/run\.app|localhost:3000/.test(await (await get(new URL(main, site))).text())) throw new Error('the app still has another API address built in');
});
const apiBase = api ?? site;
await check('the API refuses a person who is not signed in', async () => {
  const r = await get(`${apiBase}/api/v1/tasks`);
  if (r.status !== 401) throw new Error(`answered ${r.status} instead of 401`);
});
await check('the assistant refuses a person who is not signed in', async () => {
  const r = await get(`${apiBase}/api/v1/assistant/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"messages":[]}' });
  if (r.status !== 401) throw new Error(`answered ${r.status} instead of 401`);
});
await check('System health refuses a person who is not signed in', async () => {
  const r = await get(`${apiBase}/api/v1/system-health/overview`);
  if (r.status !== 401) throw new Error(`answered ${r.status} instead of 401`);
});
await check('the scheduler endpoint is closed without its secret', async () => {
  const r = await get(`${apiBase}/api/v1/internal/jobs/tick`, { method: 'POST' });
  if (r.status !== 403 && r.status !== 401) throw new Error(`answered ${r.status}`);
});
await check('the local sign-in is switched off', async () => {
  const r = await get(`${apiBase}/api/v1/auth/dev`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"token":"nobody@example.com"}' });
  if (r.status === 201 || r.status === 200) throw new Error('the mock sign-in answered: it must not be enabled in production');
});

console.log(failed ? `\n${failed} check(s) failed` : '\nAll post-deploy checks passed');
process.exit(failed ? 1 : 0);
