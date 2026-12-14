import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The Pulse phone app is a native frame around the LIVE web app. It opens the production address below, so every web or backend change a
 * person gets on pulse.econz.cloud reaches the app at the same moment, with no store release. Only native changes (a new plugin, an icon,
 * a permission, this file) need a new app build. See docs/16-MOBILE-APP.md.
 *
 * Point a test build somewhere else with PULSE_APP_URL (for example a staging address) before running `npm run sync`.
 */
const LIVE_URL = process.env.PULSE_APP_URL ?? 'https://pulse.econz.cloud';
const HOST = new URL(LIVE_URL).hostname;

const config: CapacitorConfig = {
  appId: 'cloud.econz.pulse',
  appName: 'Pulse',
  // only used when the live address cannot be reached (offline.html); the app itself is the live site
  webDir: 'www',
  server: {
    url: LIVE_URL,
    cleartext: LIVE_URL.startsWith('http://'),
    errorPath: 'offline.html',
    // links to anything else open in the phone's browser, never inside the app
    allowNavigation: [HOST],
  },
  backgroundColor: '#f3f5fa',
  android: {
    allowMixedContent: false,
    // keeps the page out from under the status bar and the gesture bar on Android 15 and newer
    adjustMarginsForEdgeToEdge: 'force',
  },
  ios: {
    contentInset: 'never',
    limitsNavigationsToAppBoundDomains: false,
  },
  plugins: {
    SplashScreen: { launchShowDuration: 700, launchAutoHide: true, backgroundColor: '#f3f5fa', showSpinner: false, splashFullScreen: true, splashImmersive: false },
    StatusBar: { style: 'LIGHT', backgroundColor: '#f3f5fa', overlaysWebView: false },
    Keyboard: { resize: 'native', resizeOnFullScreen: true },
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
