/**
 * Pulse Notification Service Worker (no server push: alerts only come from an open Pulse tab)
 *
 * - Lets the open page show persistent system notifications through `registration.showNotification()`.
 * - Opens the right place in Pulse when an alert is clicked.
 */

self.addEventListener('install', () => {
  // Activate immediately so an updated worker takes effect without waiting.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// A background tab asks for an alert here, because only the worker can see every tab: none is shown while any Pulse tab is on
// screen (that tab has its own pop-up).
self.addEventListener('message', (event) => {
  const m = event.data || {};
  if (m.type !== 'alert') return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((tabs) => {
      if (tabs.some((c) => c.visibilityState === 'visible')) return undefined;
      return self.registration.showNotification(m.title, m.options);
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const d = event.notification.data || {};
  const targetUrl = d.url || (d.taskId ? `/tasks/${d.taskId}` : '/');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // If a tab with the app is already open, focus it and take it to the page.
      for (const client of clientList) {
        if ('focus' in client && 'navigate' in client) {
          return client.focus().then(() => client.navigate(targetUrl));
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    }),
  );
});
