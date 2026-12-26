/**
 * Serves the built web app, and passes Google sign-in pages through our own address.
 *
 * Firebase sign-in opens a pop-up on its "auth domain". By default that is <project>.firebaseapp.com, which shows the project name to everyone
 * who signs in. With the auth domain set to our own address, the pop-up asks for /__/auth/... here, and this server fetches it from Firebase
 * and hands it back (Firebase's documented "proxy auth requests" set-up).
 *
 * The app's own calls (/api/...) are passed on to the API service too, so the browser only ever talks to this one address. Calling a
 * second address made the browser ask that address for permission first (a CORS "preflight") before almost every call, an extra round
 * trip to the US each time; on a phone just opened that doubled the wait. The API still sees the person's own IP address (X-Forwarded-For
 * is kept), and it still checks every call itself: this server adds no access of its own.
 *
 * Everything else is static: the same files, caching and security headers as before (dist/serve.json), with every unknown path answered by
 * index.html so the app's own routes work.
 */
import { createServer, request as httpRequest, Agent as HttpAgent } from 'node:http';
import { request as httpsRequest, Agent as HttpsAgent } from 'node:https';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const handler = createRequire(import.meta.url)('serve-handler');
// files are sent squeezed (gzip or brotli): the app is several times smaller on the way, so it opens much faster
const squeeze = createRequire(import.meta.url)('compression')();
const root = process.env.STATIC_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const upstream = `${process.env.FIREBASE_PROJECT_ID ?? 'testing-sujeeth'}.firebaseapp.com`;
const port = Number(process.env.PORT ?? 8080);
// where the API lives; API_ORIGIN can point elsewhere (a local API for checks)
const api = new URL(process.env.API_ORIGIN ?? 'https://taskapp-api-jnimlvkvmq-uc.a.run.app');
const apiTls = api.protocol === 'https:';
// connections to the API are kept open and reused, so a call does not wait for a new secure connection each time
const apiAgent = apiTls ? new HttpsAgent({ keepAlive: true, maxSockets: 128 }) : new HttpAgent({ keepAlive: true, maxSockets: 128 });
// headers that belong to one connection only, never passed on
const HOP = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'proxy-authorization'];

const config = {
  ...JSON.parse(readFileSync(path.join(root, 'serve.json'), 'utf8')),
  public: root,
  rewrites: [{ source: '**', destination: '/index.html' }],
};

/** Only Firebase's own sign-in paths are passed on; nothing else can be reached through this server. */
const isSignInPath = (url) => /^\/__\/(auth|firebase)\//.test(url) && !url.includes('..');

function passThrough(req, res) {
  const headers = { ...req.headers, host: upstream };
  delete headers.cookie; // our own cookies are none of Firebase's business
  const out = httpsRequest({ host: upstream, port: 443, method: req.method, path: req.url, headers, timeout: 15_000 }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  out.on('timeout', () => out.destroy(new Error('timeout')));
  out.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end('Sign-in is not reachable right now. Please try again.');
  });
  req.pipe(out);
}

/** The API's own calls; it checks each one itself, so any path under /api/ may go on (a search may well contain "..") */
const isApiPath = (url) => url.startsWith('/api/');

function toApi(req, res) {
  const headers = { ...req.headers, host: api.host };
  for (const h of HOP) delete headers[h];
  // the API reads the person's address from here (trust proxy, first entry). A caller can write its own entries into this header, but
  // Google's front end always adds the real address LAST, so keep only that one: otherwise a fake first entry dodges the login limit.
  const seen = String(req.headers['x-forwarded-for'] ?? '').split(',').map((a) => a.trim()).filter(Boolean);
  const caller = seen.length ? seen[seen.length - 1] : req.socket.remoteAddress;
  if (caller) headers['x-forwarded-for'] = caller;
  if (process.env.PROXY_SECRET) headers['x-pulse-proxy'] = process.env.PROXY_SECRET; // tells the API the address above can be believed
  else delete headers['x-pulse-proxy'];
  headers['x-forwarded-host'] = req.headers.host ?? '';
  const send = apiTls ? httpsRequest : httpRequest;
  const out = send({ protocol: api.protocol, hostname: api.hostname, port: api.port || (apiTls ? 443 : 80), method: req.method, path: req.url, headers, agent: apiAgent, timeout: 300_000 }, (answer) => {
    const back = { ...answer.headers };
    for (const h of HOP) delete back[h];
    res.writeHead(answer.statusCode ?? 502, back);
    answer.pipe(res);
  });
  out.on('timeout', () => out.destroy(new Error('timeout')));
  out.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ statusCode: 502, message: 'Pulse could not reach its server just now. Please try again in a moment.' }));
    } else res.destroy();
  });
  // the person left (closed the page): stop the call to the API too
  res.on('close', () => { if (!res.writableFinished) out.destroy(); });
  req.pipe(out);
}

createServer((req, res) => {
  if (isSignInPath(req.url ?? '')) return passThrough(req, res);
  if (isApiPath(req.url ?? '')) return toApi(req, res);
  return squeeze(req, res, () => handler(req, res, config));
}).listen(port, () => console.log(`[Pulse web] listening on :${port}`));
