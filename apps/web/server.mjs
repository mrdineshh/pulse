/**
 * Serves the built web app, and passes Google sign-in pages through our own address.
 *
 * Firebase sign-in opens a pop-up on its "auth domain". By default that is <project>.firebaseapp.com, which shows the project name to everyone
 * who signs in. With the auth domain set to our own address, the pop-up asks for /__/auth/... here, and this server fetches it from Firebase
 * and hands it back (Firebase's documented "proxy auth requests" set-up).
 *
 * Everything else is static: the same files, caching and security headers as before (dist/serve.json), with every unknown path answered by
 * index.html so the app's own routes work.
 */
import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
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

createServer((req, res) => {
  if (isSignInPath(req.url ?? '')) return passThrough(req, res);
  return squeeze(req, res, () => handler(req, res, config));
}).listen(port, () => console.log(`[Pulse web] listening on :${port}`));
