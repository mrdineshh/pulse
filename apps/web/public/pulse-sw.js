/**
 * Pulse Notification Service Worker
 *
 * - Shows alerts pushed by the server (Web Push), so people are told about new notifications even when Pulse is in a
 *   background tab, minimised, or closed.
 * - Lets the page show persistent system notifications through `registration.showNotification()`.
 * - Opens the right place in Pulse when an alert is clicked.
 */

self.addEventListener('install', () => {
  // Activate immediately so an updated worker takes effect without waiting.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Pulse', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Pulse';
  event.waitUntil(
    // When a Pulse window is open and visible, the page itself shows the pop-up, so a second one from the system would be a duplicate.
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      if (windows.some((c) => c.visibilityState === 'visible')) return undefined;
      return self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      // A unique tag per notification, so a new alert never silently replaces an earlier one.
      tag: data.tag || `pulse-${Date.now()}`,
      // the same alert is never shown twice
      renotify: false,
      data: { url: data.url || '/', taskId: data.taskId },
      });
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
