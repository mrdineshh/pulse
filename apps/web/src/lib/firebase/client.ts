import { type FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth, getRedirectResult, signInWithPopup, signInWithRedirect } from 'firebase/auth';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

/** False until real VITE_FIREBASE_* values are baked in at build time (docs/10-OPEN-DECISIONS.md §M4). */
export const firebaseEnabled = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId,
);

let app: FirebaseApp | undefined;

function getFirebaseApp(): FirebaseApp {
  if (!firebaseEnabled) {
    throw new Error('Firebase is not configured (missing VITE_FIREBASE_* env vars)');
  }
  if (!app) {
    app = getApps().length ? getApps()[0]! : initializeApp(firebaseConfig as Record<string, string>);
  }
  return app;
}

/**
 * Signs in with Google in a browser (the Google pop-up) and returns the Firebase ID token for exchange at POST /auth/google.
 * The phone app does not call this: it opens the phone's browser, which runs this same function and hands the result back
 * (lib/native/browserSignIn.ts).
 */
function googleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  const allowedDomain = import.meta.env.VITE_ALLOWED_EMAIL_DOMAIN;
  if (allowedDomain) provider.setCustomParameters({ hd: allowedDomain });
  return provider;
}

export async function signInWithGoogle(): Promise<string> {
  const auth = getAuth(getFirebaseApp());
  const result = await signInWithPopup(auth, googleProvider());
  return result.user.getIdToken();
}

/**
 * The same sign-in without a pop-up: this page goes to Google's account chooser and comes back to the same address.
 * Used in the phone's browser (opened by the phone app), where it needs no second tap: the page opens and goes straight to Google.
 */
export async function startGoogleRedirect(): Promise<void> {
  await signInWithRedirect(getAuth(getFirebaseApp()), googleProvider());
}

/** After coming back from Google: the Firebase ID token, or null when this page was not opened by a Google redirect. */
export async function finishGoogleRedirect(): Promise<string | null> {
  const result = await getRedirectResult(getAuth(getFirebaseApp()));
  return result ? result.user.getIdToken() : null;
}
