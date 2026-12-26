import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import './styles/index.css';
import './styles/premium.css';
// last, so the phone layout wins over the desktop rules (see the note at the top of that file)
import './styles/mobile.css';
// the look of the current design, laid over the older styles; keep it last
import './styles/design.css';
// the mock-up's own style sheet, whole and in its own order, so it wins over everything above
import './styles/pulse.css';
import './styles/port.css';
import { initPulse } from './lib/motion/pulse';

import { reloadForNewVersion } from './lib/chunkReload';
import { useIndianFormats } from './lib/locale';
import { hideBootSplash } from './lib/bootSplash';
import { initErrorReporter } from './lib/errorReporter';
import { apiClient } from './lib/api-client/client';
import { useSessionStore } from './lib/auth/session-store';

// Dates, times and numbers are written the Indian way on every screen.
useIndianFormats();
initPulse();

// Problems nobody reports (a page that crashes, an error that flashes by, a lost connection) are passed on to Admin > System health.
initErrorReporter((events) => (useSessionStore.getState().accessToken ? apiClient.systemHealth.report(events) : Promise.resolve()));

// Saying no to a confirmation cancels the call: that is not an error worth showing.
window.addEventListener('unhandledrejection', (e) => {
  if ((e.reason as { code?: string } | null)?.code === 'CANCELLED') e.preventDefault();
});

// Vite fires this when a lazily loaded script file is gone (a newer version was deployed).
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault();
  reloadForNewVersion();
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// if something stops the app from drawing, do not leave the logo on screen forever
window.setTimeout(hideBootSplash, 20_000);
