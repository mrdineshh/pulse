/**
 * Phone-screen check: opens the main pages at 390 x 844 (an ordinary phone) and fails if any of them
 *   - is wider than the screen (a sideways scroll bar on the page itself),
 *   - lacks the bottom bar (the phone layout did not switch on),
 *   - throws an error in the browser.
 * It is what keeps the phone app (which loads this same web app) from drifting: run it before every web deploy.
 *
 * Needs a browser driver once:   npm i --no-save playwright-core
 * Run against a running web app (npm run dev in apps/web, or the live address), signed in with a refresh token:
 *
 *   PULSE_URL=http://localhost:5173 PULSE_REFRESH_TOKEN=<token> node apps/web/scripts/mobile-check.mjs
 *
 * Optional: PW_BROWSER=<path to Chrome or Edge> (default: the installed Edge/Chrome), PULSE_ROUTES="/,/tasks" to check other pages,
 * SETTLE_MS=6000 to wait longer for slow data. Every request that is not a read (POST, PATCH, DELETE) is stopped here and never sent, so
 * the check can safely run against real data. Screenshots go to PULSE_SHOTS=<folder> if set.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright-core'));
} catch {
  console.error('playwright-core is not installed. Run:  npm i --no-save playwright-core');
  process.exit(2);
}

const BASE = process.env.PULSE_URL ?? 'http://localhost:5173';
const TOKEN = process.env.PULSE_REFRESH_TOKEN;
if (!TOKEN) {
  console.error('Set PULSE_REFRESH_TOKEN to a refresh token of a test person (it is only stored in the browser for this run).');
  process.exit(2);
}
const ROUTES = (process.env.PULSE_ROUTES ?? '/,/tasks,/tasks?view=board,/tasks/timeline,/scorecard,/settings,/notifications').split(',');
const SETTLE = Number(process.env.SETTLE_MS ?? 6000);
const BROWSERS = [
  process.env.PW_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executablePath = BROWSERS.find((p) => existsSync(p));

const browser = await chromium.launch({ executablePath, headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript((t) => localStorage.setItem('taskapp.refreshToken', t), TOKEN);
const page = await ctx.newPage();
await page.route('**/api/v1/**', (route) => {
  const r = route.request();
  const read = ['GET', 'HEAD', 'OPTIONS'].includes(r.method()) || r.url().includes('/auth/refresh');
  return read ? route.continue() : route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
});
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));

let failed = 0;
for (const route of ROUTES) {
  errors.length = 0;
  await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main', { timeout: 30000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(SETTLE);
  const r = await page.evaluate(() => {
    const vw = window.innerWidth;
    const bad = [];
    for (const el of document.querySelectorAll('main *')) {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && (b.right > vw + 1 || b.left < -1)) {
        let p = el.parentElement;
        let inScroller = false;
        while (p && p.tagName !== 'MAIN') {
          const o = getComputedStyle(p).overflowX;
          if (['auto', 'scroll', 'hidden', 'clip'].includes(o)) { inScroller = true; break; }
          p = p.parentElement;
        }
        if (!inScroller && getComputedStyle(el).position !== 'fixed') bad.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 2).join('.')}`);
      }
    }
    return { pageWider: document.documentElement.scrollWidth - vw, tabbar: !!document.querySelector('.m-tabbar'), bad: [...new Set(bad)].slice(0, 5) };
  });
  const problems = [];
  if (r.pageWider > 1) problems.push(`page is ${r.pageWider}px wider than the screen`);
  if (!r.tabbar) problems.push('no bottom bar (phone layout not active)');
  if (r.bad.length) problems.push(`sticks out sideways: ${r.bad.join(', ')}`);
  if (errors.length) problems.push(`browser errors: ${errors.join(' | ')}`);
  if (process.env.PULSE_SHOTS) {
    mkdirSync(process.env.PULSE_SHOTS, { recursive: true });
    await page.screenshot({ path: `${process.env.PULSE_SHOTS}/${route.replace(/[^a-z0-9]+/gi, '_') || 'home'}.png` });
  }
  console.log(`${problems.length ? 'FAIL' : 'ok  '}  ${route.padEnd(28)} ${problems.join('; ')}`);
  failed += problems.length ? 1 : 0;
}
await browser.close();
console.log(failed ? `\n${failed} page(s) need a phone-layout fix.` : '\nAll pages fit a phone screen.');
process.exit(failed ? 1 : 0);
