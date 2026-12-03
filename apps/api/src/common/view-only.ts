/**
 * What a Viewer may send to the server besides reading. Everything else that is not a read is refused, so a Viewer cannot change anything
 * even through a page that still shows a button, or by calling the server directly. Only things about the person themselves are here, with
 * asking the assistant, showing or downloading a report, and sending a bug report (the owner's list, 1 Dec 2026).
 */
const ALLOWED: [method: string, path: RegExp][] = [
  ['PATCH', /^\/me$/],
  ['PATCH', /^\/me\/active-role$/],
  ['PUT', /^\/me\/notification-preferences$/],
  ['POST', /^\/me\/notification-preferences\/push-token$/],
  ['POST', /^\/me\/push-token$/],
  ['POST', /^\/me\/onboarded$/],
  ['PATCH', /^\/notifications\/(read-all|clear-all)$/],
  ['PATCH', /^\/notifications\/[^/]+\/(read|clear)$/],
  ['POST', /^\/notifications\/web-push\/(subscribe|unsubscribe|test)$/],
  ['POST', /^\/assistant\/chat$/],
  ['POST', /^\/reports\/preview(\/export)?$/],
  ['POST', /^\/bug-reports$/],
  ['POST', /^\/whats-new\/seen$/],
  // what the app records by itself
  ['POST', /^\/audit\/events$/],
  ['POST', /^\/system-health\/client-errors$/],
];

export const VIEW_ONLY_MESSAGE = 'Your Viewer access is for looking only, so nothing can be added, changed or deleted.';

export function viewerMay(method: string, url: string): boolean {
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return true;
  const path = url.split('?')[0].replace(/^\/api\/v1(?=\/)/, '').replace(/\/+$/, '');
  return ALLOWED.some(([m, p]) => m === verb && p.test(path));
}
