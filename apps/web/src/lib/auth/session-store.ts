import { create } from 'zustand';
import type { CurrentUser } from '@taskapp/shared-types';

interface SessionState {
  accessToken: string | null;
  refreshToken: string | null;
  currentUser: CurrentUser | null;
  /** True once the async bootstrap (token exchange + /me fetch) has completed. */
  bootstrapped: boolean;
  setTokens: (accessToken: string, refreshToken: string) => void;
  setCurrentUser: (user: CurrentUser) => void;
  setBootstrapped: () => void;
  clear: () => void;
}

// Persisted in localStorage so the session survives browser restarts and tab
// closures — users should not need to re-login every day on a deployed app.
const REFRESH_TOKEN_KEY = 'taskapp.refreshToken';

export const useSessionStore = create<SessionState>((set) => ({
  accessToken: null,
  // Read from localStorage (persists across browser restarts, not just the tab)
  refreshToken: typeof localStorage !== 'undefined' ? localStorage.getItem(REFRESH_TOKEN_KEY) : null,
  currentUser: null,
  bootstrapped: false,
  setTokens: (accessToken, refreshToken) => {
    try {
      // Persist to localStorage so sessions survive browser close / restart
      localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    } catch {}
    set({ accessToken, refreshToken });
  },
  setCurrentUser: (currentUser) => set({ currentUser }),
  setBootstrapped: () => set({ bootstrapped: true }),
  clear: () => {
    try {
      localStorage.removeItem(REFRESH_TOKEN_KEY);
      // Also clear sessionStorage for safety (legacy)
      sessionStorage.removeItem(REFRESH_TOKEN_KEY);
    } catch {}
    set({ accessToken: null, refreshToken: null, currentUser: null, bootstrapped: true });
  },
}));
