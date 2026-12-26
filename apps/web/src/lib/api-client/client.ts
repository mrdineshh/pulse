import { ApiError, createApiClient, type FinishAnswer } from '@taskapp/api-client';
import { askFinishTime } from '../../components/FinishTimeHost';
import { useSessionStore } from '../auth/session-store';
import { confirmWrite } from '../confirmRules';
import { useConnectionStore } from '../connection';
import { reportRequestIssue } from '../errorReporter';

/**
 * Web-specific wrapper around the shared api-client (docs/06-FRONTEND-WEB.md §2) —
 * injects auth headers from the Zustand session store and wires up refresh/logout.
 */
// Empty string in dev — Vite's proxy (vite.config.ts) forwards /api to the local NestJS
// server. In production this is set to the deployed Cloud Run API URL at build time.
export const apiClient = createApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? '',
  getAccessToken: () => useSessionStore.getState().accessToken,
  getRefreshToken: () => useSessionStore.getState().refreshToken,
  onTokensRefreshed: (accessToken, refreshToken) => useSessionStore.getState().setTokens(accessToken, refreshToken),
  // big changes (access, rules, settings, anything that reaches other people) are confirmed first, in one place
  confirmWrite,
  // a slow or restarting server shows a short reconnecting note instead of an empty page
  onConnectionTrouble: (trouble) => useConnectionStore.getState().set(trouble),
  // calls that could not reach the server, or took very long, are passed on to system health (small, de-duplicated, never blocks)
  onRequestIssue: reportRequestIssue,
  onAuthFailure: () => {
    useSessionStore.getState().clear();
    window.location.href = '/login';
  },
});

// Marking something Completed outside working hours: the server asks when it was really finished. Asked here, once, so every button and
// page that completes a task gets the same question.
async function withFinishTime<T>(send: (finish?: FinishAnswer) => Promise<T>, finish?: FinishAnswer): Promise<T> {
  try {
    return await send(finish);
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'FINISH_TIME_NEEDED') throw err;
    const answer = await askFinishTime();
    if (!answer) throw new ApiError(0, 'CANCELLED', 'Not marked Completed');
    return send(answer);
  }
}
const { transition } = apiClient.tasks;
apiClient.tasks.transition = (id, toStatusId, holdReasonId, holdNote, finish, endDate) =>
  withFinishTime((f) => transition(id, toStatusId, holdReasonId, holdNote, f, endDate), finish);
const { finishPart } = apiClient.collaborators;
apiClient.collaborators.finishPart = (taskId, partDescription) => withFinishTime((f) => finishPart(taskId, partDescription, f));
