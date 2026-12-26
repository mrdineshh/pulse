import type {
  AccessGrantDto,
  Task,
  TaskWithDetails,
  TaskComment,
  ActivityLogEntry,
  Department,
  CurrentUser,
  Role,
  RoleWithPermissions,
  Permission,
  WorkflowDefinition,
  WorkflowStatus,
  WorkflowTransition,
  PriorityDefinition,
  CustomFieldDefinition,
  Notification,
  PaginatedResult,
  ApiErrorBody,
  TimeLog,
  ApprovalStep,
  SLAPolicy,
  SavedReport,
  ReportConfig,
  ReportMetricDefinition,
  ReportDimension,
  ReportChartType,
  ReportRunResult,
  ReportSchedule,
  ReportExportFormat,
  NotificationPreference,
  HolidayCalendar,
  Holiday,
  OnHoldReason,
  Scorecard,
  LeaderboardEntry,
  ScorecardConfig,
  ScorecardWeights,
  TaskActionRequest,
  TaskReview,
  TaskReviewAttachment,
  TaskReviewDecision,
  ReviewAttachmentUpload,
  ReviewActionInput,
  CustomerCall,
  TaskCollaboration,
  CollaboratorInvite,
  ScorecardSettings,
  CallChangeRequestItem,
  CallInput,
  CallProposedChange,
} from '@taskapp/shared-types';

/** A file attached to a task. `download_url` is a short-lived signed path (prefix with the API base URL). */
export interface TaskAttachmentInfo {
  id: string;
  task_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
  uploaded_by: { id: string; full_name?: string } | null;
  download_url: string;
}

/** An employee's request for a reviewer to add time to a task. */
export interface TimeRequest {
  id: string;
  task_id: string;
  minutes: number;
  note: string;
  logged_at: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewer_note: string | null;
  created_at: string;
  decided_at: string | null;
  requester: { id: string; full_name: string };
  reviewer: { id: string; full_name: string } | null;
  task?: { id: string; title: string };
}

export interface OvertimeRequest {
  id: string;
  task_id: string;
  user_id: string;
  requester_name: string | null;
  day: string;
  end_day?: string | null;
  minutes: number;
  kind: 'weekend_or_holiday' | 'early_or_late';
  note: string;
  proof: string;
  proof_file: { name: string; size_bytes: number; download_url: string } | null;
  status: 'pending' | 'approved' | 'rejected';
  reviewer_name: string | null;
  reviewer_note: string | null;
  created_at: string;
  decided_at: string | null;
}

export interface CallOvertimeRequest {
  id: string;
  call_id: string;
  user_id: string;
  requester_name: string | null;
  note: string;
  proof: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewer_name: string | null;
  reviewer_note: string | null;
  created_at: string;
  decided_at: string | null;
}

/** When a task was really finished: just now, or an earlier day (and, outside working hours, the time). */
export interface FinishAnswer { finished_on?: string; finished_time?: string; finished_now?: boolean; finish_note?: string }

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export interface ApiClientConfig {
  baseUrl: string;
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  onTokensRefreshed: (accessToken: string, refreshToken: string) => void;
  /** Called when the refresh token is also invalid/expired — caller should redirect to /login. */
  onAuthFailure: () => void;
  /** Asked before every change (anything but a read) is sent. Answer false and nothing is sent: the call fails with the code CANCELLED. */
  confirmWrite?: (method: string, path: string, body: unknown) => Promise<boolean>;
  /** Told true while reads are being retried because the server (or the network) is not answering, and false once it answers again. */
  onConnectionTrouble?: (trouble: boolean) => void;
  /** A last look at every answer before the app gets it (the web app uses it to keep stored colours inside its one colour family). */
  mapResponse?: (data: unknown) => unknown;
  /**
   * Told about a call that went wrong in a way the server could not record itself (no answer at all, a restarting server) or that was very slow,
   * so the app can pass it on to system health. It must never throw.
   */
  onRequestIssue?: (issue: { method: string; path: string; status: number; code: string; message: string; durationMs: number; requestId: string | null; kind: 'request' | 'slow' }) => void;
}

// ---- System health (admin) ----
export interface SystemIssueRow { id: string; source: string; title: string; route: string | null; severity: 'critical' | 'high' | 'medium' | 'low'; status: 'new' | 'investigating' | 'fixed' | 'ignored'; occurrences: number; users_affected: number; first_seen_at: string; last_seen_at: string; regressed: boolean; ai_summary: string | null; ai_analyzed_at: string | null }
export interface SystemCheck { key: string; label: string; proves: string; status: 'pass' | 'warn' | 'fail'; ms: number; detail: string }
export interface SystemCheckRun { id: string; started_at: string; duration_ms: number; ok: boolean; trigger: string; release: string | null; results: SystemCheck[] }
export interface AiUsage {
  month: string;
  prices_usd_per_million_tokens: { input: number; output: number };
  by_purpose: { purpose: 'assistant' | 'analysis' | 'check'; calls: number; input_tokens: number; output_tokens: number; cost_usd: number; cost_inr: number }[];
  total: { calls: number; input_tokens: number; output_tokens: number; cost_usd: number; cost_inr: number };
  today: { calls: number; input_tokens: number; output_tokens: number; cost_usd: number; cost_inr: number };
  projected_month_usd: number;
  projected_month_inr: number;
  usd_to_inr: number;
  analysis: { used: number; limit: number; left: number };
}

export interface SystemOverview {
  open: number; serious: number; new_today: number; regressed: number; people_affected_24h: number; reports_dropped: number;
  people_affected: { user_id: string; name: string; avatar_url: string | null; times: number; last_at: string; issue_id: string; issue_title: string; issue_status: string }[];
  trend: { day: string; count: number }[];
  top: { id: string; title: string; severity: string; source: string; occurrences: number; users_affected: number; last_seen_at: string; regressed: boolean }[];
  by_source: { source: string; count: number }[];
  checks: SystemCheckRun | null;
  performance: { calls: number; error_rate_pct: number; average_ms: number };
  assistant_open: number;
  pipeline: {
    capturing: { on: boolean; last_event_at: string | null; dropped: number };
    analysis: { day: string; used: number; limit: number; left: number };
    checks: { last_run_at: string | null; ok: boolean | null };
    scheduler: { last_tick_at: string | null; applicable: boolean };
    digest: { last_sent_day: string | null };
  };
}
export interface SystemIssueDetail {
  issue: SystemIssueRow & { sample_stack: string | null; sample_context: Record<string, unknown> | null; release: string | null; status_note: string | null; status_at: string | null; ai_cause: string | null; ai_suggestion: string | null; ai_impact: string | null; ai_files: string[] | null; ai_severity: string | null; ai_confidence: string | null; ai_error: string | null };
  events: { id: string; occurred_at: string; page: string | null; release: string | null; request_id: string | null; status_code: number | null; duration_ms: number | null; message: string; role_name: string | null; context: Record<string, unknown> | null; user: { id: string; full_name: string; avatar_url: string | null } | null }[];
  per_day: { day: string; count: number }[];
  fix_prompt: string;
  analysis_budget: { used: number; limit: number; left: number };
}
export interface SystemPerformance {
  hours: number; calls: number; errors: number; error_rate_pct: number; average_ms: number;
  slowest: { route: string; calls: number; errors: number; slow: number; average_ms: number; slowest_ms: number }[];
  failing: { route: string; calls: number; errors: number; slow: number; average_ms: number; slowest_ms: number }[];
  busiest: { route: string; calls: number; errors: number; slow: number; average_ms: number; slowest_ms: number }[];
  hourly: { hour: string; calls: number; errors: number; average_ms: number }[];
}
export interface AssistantLogItem {
  id: string; question: string; answer: string; outcome: string; outcome_label: string; reason: string | null; flagged: boolean; review: 'none' | 'open' | 'taught' | 'left' | 'fixed'; review_note: string | null;
  trace: { name: string; ok: boolean; status: string | null; note: string | null }[]; steps: number; turns: number; duration_ms: number | null; role_name: string | null; created_at: string;
  user: { id: string; full_name: string; avatar_url: string | null } | null;
  suggestions: { kind: string; id: string; label: string; phrase: string; score: number }[];
}
export interface AssistantSummary {
  days: number; total: number; people: number; answered: number; declined_by_design: number; needs_a_look: number; open_to_review: number; average_seconds: number;
  by_outcome: { outcome: string; label: string; count: number; fixable: boolean }[];
}
export interface EntityAliasRow { id: string; kind: 'department' | 'person'; alias: string; target_id: string; target_label: string; created_at: string; created_by: string | null }

/** serverTime - deviceTime in ms, updated from the `x-server-time` response header. */
let serverClockOffsetMs = 0;

/** Current time corrected to the server clock (use for live timers). */
export function serverNow(): number {
  return Date.now() + serverClockOffsetMs;
}

function recordServerTime(res: Response, sentAt: number) {
  const raw = res.headers.get('x-server-time');
  const serverTime = raw ? Number(raw) : NaN;
  if (!Number.isFinite(serverTime)) return;
  const receivedAt = Date.now();
  // Assume the server stamped the header mid-flight.
  serverClockOffsetMs = Math.round(serverTime - (sentAt + receivedAt) / 2);
}

/**
 * Platform-agnostic typed API client shared by web and mobile (docs/01-ARCHITECTURE.md §4) —
 * both call the same functions (e.g. `tasksApi.list(filters)`); only how tokens are stored
 * differs per platform, injected via ApiClientConfig.
 */
export interface UserAccess {
  user: { id: string; full_name: string; email: string; is_active: boolean };
  primary_department_id: string;
  departments: {
    department_id: string;
    name: string;
    is_primary: boolean;
    is_head: boolean;
    roles: { role_id: string; name: string }[];
  }[];
  org_roles: { role_id: string; name: string }[];
  overrides: { permission_key: string; effect: 'grant' | 'deny' }[];
  suspension: { is_suspended: boolean; at: string | null; until: string | null; reason: string | null };
  effective_permissions: string[];
  grants: (AccessGrantDto & { is_expired: boolean })[];
}

/** Waits between the retries of a read that could not get an answer (about 14 seconds in all). */
const RETRY_DELAYS_MS = [800, 2000, 4000, 7000];
const READ_TIMEOUT_MS = 25_000;
const WRITE_TIMEOUT_MS = 60_000;

/** The last time the page was hidden or shown again, or its timers stalled (computer asleep, tab throttled): a long wait around that time is not the server being slow. */
let lastPauseAt = 0;
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', () => { lastPauseAt = Date.now(); });
  let tick = Date.now();
  window.setInterval(() => { const now = Date.now(); if (now - tick > 4000) lastPauseAt = now; tick = now; }, 1000);
}

export function createApiClient(config: ApiClientConfig) {
  let refreshInFlight: Promise<string | null> | null = null;
  let troubled = false;
  const setTrouble = (v: boolean) => {
    if (troubled === v) return;
    troubled = v;
    config.onConnectionTrouble?.(v);
  };

  /**
   * fetch with a time limit, so a hanging server can never leave a page loading for ever, and (for reads) a few quiet retries when the
   * server is restarting or the network blinks: the person sees a short "reconnecting" note instead of a blank page.
   */
  async function send(url: string, init: RequestInit, retry: boolean): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), retry ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
      try {
        const res = await fetch(url, { ...init, signal: ctrl.signal });
        clearTimeout(timer);
        if ((res.status === 502 || res.status === 503 || res.status === 504) && retry && attempt < RETRY_DELAYS_MS.length) {
          setTrouble(true);
          await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
          continue;
        }
        if (res.status < 500) setTrouble(false);
        return res;
      } catch {
        clearTimeout(timer);
        const timedOut = ctrl.signal.aborted;
        if (retry && attempt < RETRY_DELAYS_MS.length) {
          setTrouble(true);
          await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
          continue;
        }
        if (config.onRequestIssue && !url.includes('/system-health/client-errors') && (typeof navigator === 'undefined' || navigator.onLine !== false)) config.onRequestIssue({ method: init.method ?? 'GET', path: url.replace(config.baseUrl, '').replace('/api/v1', ''), status: 0, code: timedOut ? 'TIMEOUT' : 'NETWORK', message: timedOut ? 'The server did not answer in time' : 'The server could not be reached', durationMs: 0, requestId: null, kind: 'request' });
        throw new ApiError(0, timedOut ? 'TIMEOUT' : 'NETWORK', timedOut ? 'Pulse took too long to answer. Please try again.' : 'Could not reach the server: check your connection and try again.');
      }
    }
  }

  async function refreshAccessToken(): Promise<string | null> {
    const refreshToken = config.getRefreshToken();
    if (!refreshToken) return null;

    // signing in again is safe to repeat, so it gets the same quiet retries as a read
    const res = await send(`${config.baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    }, true);
    // Only a refresh token the server actually rejects ends the session; outages and rate limits do not.
    if (res.status === 400 || res.status === 401 || res.status === 403) return null;
    if (!res.ok) throw new ApiError(res.status, 'REFRESH_UNAVAILABLE', 'The server is busy — try again in a moment.');

    const body = (await res.json()) as { access_token: string; refresh_token: string };
    config.onTokensRefreshed(body.access_token, body.refresh_token);
    return body.access_token;
  }

  /** True when the page was hidden, in the background or asleep at any time since `since`, so a long wait says nothing about the server. */
  const pausedSince = (since: number): boolean => {
    if (typeof document === 'undefined') return false;
    if (document.visibilityState === 'hidden') return true;
    return lastPauseAt >= since;
  };

  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { skipAuthRetry?: boolean } = {},
  ): Promise<T> {
    if (method !== 'GET' && !opts.skipAuthRetry && config.confirmWrite && !(await config.confirmWrite(method, path, body))) {
      throw new ApiError(0, 'CANCELLED', 'Cancelled');
    }
    const accessToken = config.getAccessToken();
    const sentAt = Date.now();
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    const res = await send(`${config.baseUrl}/api/v1${path}`, {
      method,
      headers: {
        // multipart bodies need the browser to set the boundary itself
        ...(isForm ? {} : { 'Content-Type': 'application/json' }),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    }, method === 'GET');

    recordServerTime(res, sentAt);
    const tookMs = Date.now() - sentAt;
    if (config.onRequestIssue && !path.startsWith('/system-health/client-errors')) {
      const requestId = res.headers.get('x-request-id');
      // only what the server could not write down itself: a gateway error (the app was down or restarting) and very slow answers
      if (res.status === 502 || res.status === 503 || res.status === 504) config.onRequestIssue({ method, path, status: res.status, code: 'UNAVAILABLE', message: `${method} ${path} answered ${res.status}`, durationMs: tookMs, requestId, kind: 'request' });
      // a call that only looked slow because the tab was in the background or the computer slept is not a slow server
      // (the assistant thinking, and report or export files being built, are slow by nature: the server judges those with their own, longer limits)
      else if (tookMs > 6000 && res.status < 500 && !pausedSince(sentAt) && !/\/assistant\/chat|\/reports\/|\/export|\/download|\/attachments|\/proof/.test(path)) config.onRequestIssue({ method, path, status: res.status, code: 'SLOW', message: `${method} ${path} took ${Math.round(tookMs / 100) / 10} seconds`, durationMs: tookMs, requestId, kind: 'slow' });
    }

    if (res.status === 401 && !opts.skipAuthRetry) {
      refreshInFlight ??= refreshAccessToken().finally(() => {
        refreshInFlight = null;
      });
      const newToken = await refreshInFlight;
      if (newToken) {
        return request<T>(method, path, body, { skipAuthRetry: true });
      }
      config.onAuthFailure();
      throw new ApiError(401, 'UNAUTHENTICATED', 'Session expired');
    }

    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as ApiErrorBody | null;
      throw new ApiError(
        res.status,
        errBody?.error.code ?? 'UNKNOWN_ERROR',
        errBody?.error.message ?? res.statusText,
        errBody?.error.details,
      );
    }

    if (res.status === 204) return undefined as T;
    const data = await res.json();
    return (config.mapResponse ? config.mapResponse(data) : data) as T;
  }

  /** For binary downloads (report export) — same auth/refresh handling as `request`, but resolves a Blob instead of JSON. */
  async function requestBlob(method: string, path: string, body?: unknown, opts: { skipAuthRetry?: boolean } = {}): Promise<Blob> {
    const accessToken = config.getAccessToken();
    const res = await fetch(`${config.baseUrl}/api/v1${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401 && !opts.skipAuthRetry) {
      refreshInFlight ??= refreshAccessToken().finally(() => {
        refreshInFlight = null;
      });
      const newToken = await refreshInFlight;
      if (newToken) return requestBlob(method, path, body, { skipAuthRetry: true });
      config.onAuthFailure();
      throw new ApiError(401, 'UNAUTHENTICATED', 'Session expired');
    }

    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as ApiErrorBody | null;
      throw new ApiError(res.status, errBody?.error.code ?? 'UNKNOWN_ERROR', errBody?.error.message ?? res.statusText, errBody?.error.details);
    }
    return res.blob();
  }

  return {
    /** Prefixes an API-relative path (e.g. a signed download_url) with the configured base URL. */
    resolveUrl: (path: string) => (path.startsWith('http') ? path : `${config.baseUrl}${path}`),
    auth: {
      google: (token: string) => request<{ access_token: string; refresh_token: string }>('POST', '/auth/google', { token }),
      dev: (token: string) => request<{ access_token: string; refresh_token: string }>('POST', '/auth/dev', { token }),
      logout: () => request<{ success: boolean }>('POST', '/auth/logout'),
      /** A fresh session from an existing one (the phone app signing in with the session of the phone's browser). */
      refresh: (refresh_token: string) => request<{ access_token: string; refresh_token: string }>('POST', '/auth/refresh', { refresh_token }, { skipAuthRetry: true }),
    },
    me: {
      get: () => request<CurrentUser & { roles: { id: string; name: string }[] }>('GET', '/me'),
      update: (data: { full_name?: string; avatar_url?: string | null }) => request('PATCH', '/me', data),
      avatars: () => request<{ id: string; full_name: string; avatar_url: string }[]>('GET', '/users/avatars'),
      markOnboarded: () => request<{ success: boolean }>('POST', '/me/onboarded'),
      notificationPreferences: () => request<NotificationPreference[]>('GET', '/me/notification-preferences'),
      updateNotificationPreferences: (preferences: NotificationPreference[]) =>
        request<{ success: boolean }>('PUT', '/me/notification-preferences', { preferences }),
      setActiveRole: (roleId: string) =>
        request<{ success: boolean; active_role_id: string }>('PATCH', '/me/active-role', { role_id: roleId }),
    },
    departments: {
      list: () => request<Department[]>('GET', '/departments'),
      create: (data: { name: string; slug: string; description?: string }) =>
        request<Department>('POST', '/departments', data),
      update: (id: string, data: Partial<{ name: string; description: string; is_active: boolean; head_user_id: string }>) =>
        request<Department>('PATCH', `/departments/${id}`, data),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/departments/${id}`),
    },
    roles: {
      list: () => request<RoleWithPermissions[]>('GET', '/roles'),
      get: (id: string) => request<RoleWithPermissions>('GET', `/roles/${id}`),
      create: (data: { name: string; description?: string; department_id?: string | null; permission_keys?: string[] }) =>
        request<RoleWithPermissions>('POST', '/roles', data),
      update: (id: string, data: Partial<{ name: string; description: string; department_id: string | null; permission_keys: string[] }>) =>
        request<RoleWithPermissions>('PATCH', `/roles/${id}`, data),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/roles/${id}`),
      permissions: () => request<Permission[]>('GET', '/permissions'),
      assignToUser: (userId: string, roleId: string, departmentId?: string) =>
        request('POST', `/users/${userId}/roles`, { role_id: roleId, department_id: departmentId }),
      removeFromUser: (userId: string, roleId: string, departmentId?: string | null) =>
        request<{ success: boolean }>('DELETE', `/users/${userId}/roles/${roleId}${qs({ department_id: departmentId ?? undefined })}`),
    },
    /** Everything about one person's access: departments, per-department roles, heads, overrides, suspension. */
    userAccess: {
      get: (id: string) => request<UserAccess>('GET', `/users/${id}/access`),
      addDepartment: (id: string, departmentId: string) => request('PUT', `/users/${id}/departments/${departmentId}`),
      removeDepartment: (id: string, departmentId: string) => request('DELETE', `/users/${id}/departments/${departmentId}`),
      setPrimary: (id: string, departmentId: string) => request('PUT', `/users/${id}/primary-department`, { department_id: departmentId }),
      makeHead: (id: string, departmentId: string) => request('PUT', `/users/${id}/head/${departmentId}`),
      stepDown: (id: string, departmentId: string) => request('DELETE', `/users/${id}/head/${departmentId}`),
      setOverride: (id: string, permissionKey: string, effect: 'grant' | 'deny') =>
        request('PUT', `/users/${id}/permission-overrides`, { permission_key: permissionKey, effect }),
      clearOverride: (id: string, permissionKey: string) => request('DELETE', `/users/${id}/permission-overrides/${permissionKey}`),
      addGrant: (id: string, data: { feature: string; scope_type: 'org' | 'department' | 'person'; scope_id?: string; note?: string; expires_at?: string }) =>
        request('POST', `/users/${id}/access-grants`, data),
      removeGrant: (id: string, grantId: string) => request('DELETE', `/users/${id}/access-grants/${grantId}`),
      suspend: (id: string, data: { until?: string; reason?: string }) => request('POST', `/users/${id}/suspend`, data),
      restore: (id: string) => request('POST', `/users/${id}/restore-access`),
    },
    users: {
      list: (params?: { department_id?: string; is_active?: boolean }) =>
        request<unknown[]>(
          'GET',
          `/users${qs({ department_id: params?.department_id, is_active: params?.is_active === undefined ? undefined : String(params.is_active) })}`,
        ),
      get: (id: string) => request<unknown>('GET', `/users/${id}`),
      invite: (data: {
        email: string;
        full_name: string;
        primary_department_id: string;
        work_country: string;
        work_state: string;
        manager_id?: string;
        role_ids?: string[];
      }) => request('POST', '/users', data),
      update: (id: string, data: Record<string, unknown>) => request('PATCH', `/users/${id}`, data),
      /** Deactivates the account (history is preserved). Reactivate with update(id, { is_active: true }). */
      deactivate: (id: string) => request<{ success: boolean; message?: string }>('DELETE', `/users/${id}`),
      /** Admin only, deactivated accounts only: erases the person (kept as an anonymous shell if history refers to them). */
      deletePermanently: (id: string) => request<{ success: boolean; result: 'deleted' | 'anonymized'; message: string }>('DELETE', `/users/${id}/permanent`),
    },
    onHoldReasons: {
      list: () => request<OnHoldReason[]>('GET', '/on-hold-reasons'),
      create: (label: string) => request<OnHoldReason>('POST', '/on-hold-reasons', { label }),
      update: (id: string, data: Partial<{ label: string; is_active: boolean }>) =>
        request<OnHoldReason>('PATCH', `/on-hold-reasons/${id}`, data),
      remove: (id: string) => request<{ success: boolean; mode?: 'deleted' | 'deactivated'; used_by_tasks?: number }>('DELETE', `/on-hold-reasons/${id}`),
    },
    audit: {
      list: (p: { user_id?: string; kind?: string; from?: string; to?: string; q?: string; path?: string; errors_only?: boolean; page?: number; limit?: number }) => {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== '' && v !== false) qs.set(k, String(v));
        return request<ActivityPage>('GET', `/audit/activity?${qs.toString()}`);
      },
      people: () => request<{ user_id: string; name: string; events: number; last_seen: string | null }[]>('GET', '/audit/people'),
    },
    accessLog: {
      list: (userId?: string) => request<{ id: string; actor_name: string | null; target_id: string; target_name: string | null; action: string; detail: string | null; created_at: string }[]>('GET', `/access-log${userId ? `?user_id=${userId}` : ''}`),
    },
    notify: {
      broadcast: (input: { title: string; message: string; link?: string; everyone?: boolean; department_ids?: string[]; user_ids?: string[]; email?: boolean }) =>
        request<{ sent: number }>('POST', '/notifications/broadcast', input),
    },
    collaborators: {
      list: (taskId: string) => request<TaskCollaboration>('GET', `/tasks/${taskId}/collaborators`),
      invites: () => request<CollaboratorInvite[]>('GET', '/tasks/collaborator-invites'),
      add: (taskId: string, input: { user_ids: string[]; my_part?: string; part_note?: string; part_days?: Record<string, number> }) => request<TaskCollaboration>('POST', `/tasks/${taskId}/collaborators`, input),
      /** Group project: puts people on the task (added at once, no invitation). */
      addMembers: (taskId: string, userIds: string[]) => request<TaskCollaboration>('POST', `/tasks/${taskId}/members`, { user_ids: userIds }),
      respond: (taskId: string, accept: boolean, partDescription?: string) =>
        request<TaskCollaboration | { accepted: false }>('POST', `/tasks/${taskId}/collaborators/respond`, { accept, part_description: partDescription }),
      updatePart: (taskId: string, userId: string, input: { part_description?: string; planned_start?: string | null; planned_end?: string | null }) =>
        request<TaskCollaboration>('PATCH', `/tasks/${taskId}/collaborators/${userId}`, input),
      finishPart: (taskId: string, partDescription?: string, finish?: FinishAnswer) => request<TaskCollaboration & { outcome: 'handed_over' | 'completed' | 'waiting_for_invites'; on_hold?: boolean }>('POST', `/tasks/${taskId}/collaborators/finish-part`, { ...(partDescription ? { part_description: partDescription } : {}), ...finish }),
      remove: (taskId: string, userId: string) => request<TaskCollaboration>('DELETE', `/tasks/${taskId}/collaborators/${userId}`),
    },
    calls: {
      list: (params: { department_id?: string; owner_id?: string; from?: string; to?: string; pending_details?: boolean; q?: string } = {}) => {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
        const query = qs.toString();
        return request<CustomerCall[]>('GET', `/calls${query ? `?${query}` : ''}`);
      },
      summary: (params: { department_id?: string; owner_id?: string; from?: string; to?: string; team?: '1' } = {}) => {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
        const query = qs.toString();
        return request<CallsSummary>('GET', `/calls/summary${query ? `?${query}` : ''}`);
      },
      get: (id: string) => request<CustomerCall>('GET', `/calls/${id}`),
      create: (input: CallInput) => request<CustomerCall>('POST', '/calls', input),
      update: (id: string, input: Partial<CallInput>) => request<CustomerCall>('PATCH', `/calls/${id}`, input),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/calls/${id}`),
      requestChange: (id: string, input: CallProposedChange & { reason: string }) => request<unknown>('POST', `/calls/${id}/change-requests`, input),
      overtime: (id: string) => request<{ can_decide: boolean; can_ask: boolean; requests: CallOvertimeRequest[] }>('GET', `/calls/${id}/overtime`),
      requestOvertime: (id: string, body: { note: string; proof?: string }) => request<CallOvertimeRequest>('POST', `/calls/${id}/overtime`, body),
      decideOvertime: (requestId: string, decision: 'approved' | 'rejected', note?: string) => request<{ success: boolean }>('POST', `/calls/overtime/${requestId}/decide`, { decision, note }),
      pendingOvertime: () => request<{ id: string; call_id: string; customer_name: string; requester_name: string | null; note: string; created_at: string }[]>('GET', '/calls/overtime/pending'),
      pendingChanges: () => request<CallChangeRequestItem[]>('GET', '/calls/change-requests/pending'),
      decideChange: (requestId: string, decision: 'approved' | 'rejected', note?: string) =>
        request<{ success: boolean }>('POST', `/calls/change-requests/${requestId}/decide`, { decision, note }),
      convertTasks: (taskIds: string[]) =>
        request<{ succeeded: number; failed: number; results: { id: string; ok: boolean; error?: string; callId?: string }[] }>('POST', '/calls/convert', { task_ids: taskIds }),
    },
    holidayCalendars: {
      list: () => request<HolidayCalendar[]>('GET', '/holiday-calendars'),
      /** Every active holiday (any signed-in user): `YYYY-MM-DD` + name. */
      org: () => request<{ date: string; name: string }[]>('GET', '/holiday-calendars/org'),
      syncNow: () => request<{ added: number; updated: number; source: string }>('POST', '/holiday-calendars/sync'),
      create: (data: { country: string; state: string }) =>
        request<HolidayCalendar>('POST', '/holiday-calendars', data),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/holiday-calendars/${id}`),
      addHoliday: (calendarId: string, data: { date: string; name: string }) =>
        request<Holiday>('POST', `/holiday-calendars/${calendarId}/holidays`, data),
      bulkAddHolidays: (calendarId: string, holidays: { date: string; name: string }[]) =>
        request<{ created: number; submitted: number }>('POST', `/holiday-calendars/${calendarId}/holidays/bulk`, { holidays }),
      removeHoliday: (calendarId: string, holidayId: string) =>
        request<{ success: boolean }>('DELETE', `/holiday-calendars/${calendarId}/holidays/${holidayId}`),
    },
    workflows: {
      list: () => request<WorkflowDefinition[]>('GET', '/workflows'),
      create: (data: { name: string; department_id?: string | null; is_default?: boolean }) =>
        request<WorkflowDefinition>('POST', '/workflows', data),
      update: (id: string, data: Partial<WorkflowDefinition>) => request<WorkflowDefinition>('PATCH', `/workflows/${id}`, data),
      statuses: (id: string) => request<WorkflowStatus[]>('GET', `/workflows/${id}/statuses`),
      addStatus: (workflowId: string, data: Omit<WorkflowStatus, 'id' | 'workflow_id'>) =>
        request<WorkflowStatus>('POST', `/workflows/${workflowId}/statuses`, data),
      updateStatus: (id: string, data: Partial<WorkflowStatus>) => request<WorkflowStatus>('PATCH', `/statuses/${id}`, data),
      removeStatus: (id: string) => request<{ success: boolean }>('DELETE', `/statuses/${id}`),
      transitions: (workflowId: string) => request<WorkflowTransition[]>('GET', `/workflows/${workflowId}/transitions`),
      addTransition: (
        workflowId: string,
        data: { from_status_id: string; to_status_id: string; required_permission?: string | null; requires_approval?: boolean },
      ) => request<WorkflowTransition>('POST', `/workflows/${workflowId}/transitions`, data),
      updateTransition: (id: string, data: { required_permission?: string | null; requires_approval?: boolean }) =>
        request<WorkflowTransition>('PATCH', `/transitions/${id}`, data),
      removeTransition: (id: string) => request<{ success: boolean }>('DELETE', `/transitions/${id}`),
    },
    priorities: {
      list: (departmentId?: string) => request<PriorityDefinition[]>('GET', `/priorities${qs({ department_id: departmentId })}`),
      create: (data: Omit<PriorityDefinition, 'id' | 'is_active'>) => request<PriorityDefinition>('POST', '/priorities', data),
      update: (id: string, data: Partial<PriorityDefinition>) => request<PriorityDefinition>('PATCH', `/priorities/${id}`, data),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/priorities/${id}`),
    },
    customFields: {
      list: (departmentId?: string) => request<CustomFieldDefinition[]>('GET', `/custom-fields${qs({ department_id: departmentId })}`),
      create: (data: Omit<CustomFieldDefinition, 'id' | 'is_active'>) => request<CustomFieldDefinition>('POST', '/custom-fields', data),
      update: (id: string, data: Partial<CustomFieldDefinition>) => request<CustomFieldDefinition>('PATCH', `/custom-fields/${id}`, data),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/custom-fields/${id}`),
    },
    tasks: {
      list: (params?: Record<string, string | undefined>) => request<PaginatedResult<Task>>('GET', `/tasks${qs(params)}`),
      stageCounts: (params?: Record<string, string | undefined>) => request<{ all: number; todo: number; in_progress: number; in_review: number; blocked: number; on_hold: number; done: number; cancelled: number; overdue: number }>('GET', `/tasks/stage-counts${qs(params)}`),
      get: (id: string, parent?: string) => request<TaskWithDetails>('GET', `/tasks/${id}${parent ? `?parent=${encodeURIComponent(parent)}` : ''}`),
      create: (data: Record<string, unknown>) => request<TaskWithDetails>('POST', '/tasks', data),
      update: (id: string, data: Record<string, unknown>) => request<TaskWithDetails>('PATCH', `/tasks/${id}`, data),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/tasks/${id}`),
      assign: (id: string, assigneeId: string | null, endDate?: { new_due_date: string; date_reason: string }) => request<Task>('POST', `/tasks/${id}/assign`, { assignee_id: assigneeId, ...endDate }),
      transition: (id: string, toStatusId: string, onHoldReasonId?: string, onHoldNote?: string, finish?: FinishAnswer, endDate?: { new_due_date: string; date_reason: string; is_rework?: boolean }) =>
        request<Task | { pending_approval: true; approval_step: ApprovalStep }>(
          'POST',
          `/tasks/${id}/transition`,
          { to_status_id: toStatusId, on_hold_reason_id: onHoldReasonId, on_hold_note: onHoldNote || undefined, ...finish, ...endDate },
        ),
      activity: (id: string) => request<ActivityLogEntry[]>('GET', `/tasks/${id}/activity`),
      comments: (id: string) => request<TaskComment[]>('GET', `/tasks/${id}/comments`),
      addComment: (id: string, body: string) => request<TaskComment>('POST', `/tasks/${id}/comments`, { body }),
      // v1.1
      overtime: (id: string) => request<OvertimeRequest[]>('GET', `/tasks/${id}/overtime`),
      requestOvertime: (id: string, body: { day: string; end_day?: string; minutes?: number; note: string; proof?: string }) => request<OvertimeRequest>('POST', `/tasks/${id}/overtime`, body),
      uploadOvertimeProof: (requestId: string, file: File) => {
        const form = new FormData();
        form.append('file', file);
        return request<{ name: string; size_bytes: number; download_url: string }>('POST', `/tasks/overtime/${requestId}/proof`, form);
      },
      pendingOvertime: () => request<{ id: string; task_id: string; task_title: string; requester_name: string | null; day: string; end_day: string | null; minutes: number; note: string; created_at: string }[]>('GET', '/tasks/overtime/pending'),
      decideOvertime: (requestId: string, decision: 'approved' | 'rejected', reviewerNote?: string) => request<{ success: boolean }>('POST', `/tasks/overtime/${requestId}/decide`, { decision, reviewer_note: reviewerNote }),
      timeRequests: (id: string) => request<TimeRequest[]>('GET', `/tasks/${id}/time-requests`),
      requestTime: (id: string, minutes: number, note: string, loggedAt?: string) =>
        request<TimeRequest>('POST', `/tasks/${id}/time-requests`, { minutes, note, logged_at: loggedAt }),
      pendingTimeRequests: () => request<TimeRequest[]>('GET', '/tasks/time-requests/pending'),
      marksWorth: (p: { department_id: string; unit?: string; value?: number; start?: string; due?: string; priority_id?: string; assignee_id?: string; group?: boolean }) =>
        request<MarksWorth | null>('GET', `/tasks/marks-worth${qs({ ...p, value: p.value === undefined ? undefined : String(p.value), group: p.group ? 'true' : undefined })}`),
      marksTracker: (id: string) => request<MarksTracker | null>('GET', `/tasks/${id}/marks-tracker`),
      pendingMarks: () => request<PendingMarksTask[]>('GET', '/tasks/marks-approvals/pending'),
      decideMarks: (id: string, body: { decision: 'approved' | 'rejected'; note?: string }) =>
        request<{ id: string; marks_status: string }>('POST', `/tasks/${id}/marks-decision`, body),
      decideTimeRequest: (requestId: string, decision: 'approved' | 'rejected', reviewerNote?: string) =>
        request<TimeRequest>('POST', `/tasks/time-requests/${requestId}/decide`, { decision, reviewer_note: reviewerNote }),
      timeLogs: (id: string) => request<TimeLog[]>('GET', `/tasks/${id}/time-logs`),
      addTimeLog: (id: string, minutes: number, note?: string, loggedAt?: string, userId?: string) =>
        request<TimeLog>('POST', `/tasks/${id}/time-logs`, { minutes, note, logged_at: loggedAt, user_id: userId }),
      updateTimeLog: (id: string, logId: string, data: { minutes?: number; note?: string; logged_at?: string }) =>
        request<TimeLog>('PATCH', `/tasks/${id}/time-logs/${logId}`, data),
      deleteTimeLog: (id: string, logId: string) => request<{ success: boolean; total_logged_minutes: number }>('DELETE', `/tasks/${id}/time-logs/${logId}`),
      // Phase 2 (docs/10-OPEN-DECISIONS.md §H2)
      submitEstimate: (id: string, value: number, unit: 'hours' | 'days') =>
        request<Task>('POST', `/tasks/${id}/estimate`, { value, unit }),
      markOverdue: (id: string, note?: string) => request<TaskWithDetails>('POST', `/tasks/${id}/mark-overdue`, { note }),
      nudge: (id: string, note?: string) => request<{ reminded: number; waiting: string[] }>('POST', `/tasks/${id}/nudge`, { note }),
      requestChange: (id: string, body: { note?: string; start_date?: string; due_date?: string; assignee_id?: string; proposed_unit?: 'days' | 'hours'; proposed_hours?: number }) => request<{ sent: number; id: string }>('POST', `/tasks/${id}/change-request`, body),
      pendingChangeRequests: () => request<ChangeRequestItem[]>('GET', '/tasks/change-requests/pending'),
      changeType: (id: string, unit: 'days' | 'hours', hoursPerDay?: number) =>
        request<{ success: boolean }>('POST', `/tasks/${id}/change-type`, { unit, hours_per_day: hoursPerDay }),
      decideChangeRequest: (id: string, decision: 'approved' | 'rejected', note?: string, extraMarks?: boolean) =>
        request<{ success: boolean; decision: string; applied: boolean }>('POST', `/tasks/change-requests/${id}/decide`, { decision, note, extra_marks: extraMarks }),
      approvalSteps: (id: string) => request<ApprovalStep[]>('GET', `/tasks/${id}/approval-steps`),
      attachments: (id: string) => request<TaskAttachmentInfo[]>('GET', `/tasks/${id}/attachments`),
      uploadAttachment: (id: string, file: File) => {
        const form = new FormData();
        form.append('file', file);
        return request<TaskAttachmentInfo>('POST', `/tasks/${id}/attachments`, form);
      },
      removeAttachment: (attachmentId: string) => request<{ success: boolean }>('DELETE', `/attachments/${attachmentId}`),
      adjustOutcome: (id: string, input: { completed_on?: string; total_minutes?: number; note?: string; user_id?: string }) =>
        request<TaskWithDetails>('PATCH', `/tasks/${id}/outcome`, input),
      bulk: (payload: {
        ids: string[];
        action: 'reassign' | 'transition' | 'archive' | 'delete';
        assignee_id?: string | null;
        status_id?: string;
      } & FinishAnswer) => request<{ succeeded: number; failed: number; results: { id: string; ok: boolean; error?: string }[] }>('POST', '/tasks/bulk', payload),
      /** Manager review decision — approve (→ done) or request_changes (→ to-do), with optional reference attachments. */
      reviewAction: (
        id: string,
        action: 'approve' | 'request_changes',
        comment?: string,
        attachments?: ReviewAttachmentUpload[],
        endDate?: { new_due_date: string; date_reason: string },
      ) => request<unknown>('POST', `/tasks/${id}/review-action`, { action, comment, attachments, ...endDate }),
      getReviews: (id: string) => request<TaskReview[]>('GET', `/tasks/${id}/reviews`),
      resubmitReview: (id: string, note?: string) =>
        request<{ success: boolean; message: string }>('POST', `/tasks/${id}/reviews/resubmit`, { note }),
      /** Employee clock-out — banks the active session time and stops the timer without changing status. */
      clockOut: (id: string) => request<unknown>('POST', `/tasks/${id}/clock-out`, {}),
      /** Employee clock-in — resumes the active session timer on an In Progress task. */
      clockIn: (id: string) => request<unknown>('POST', `/tasks/${id}/clock-in`, {}),
      nudgeCollaborator: (taskId: string, userId: string) => request<{ success: boolean }>('POST', `/tasks/${taskId}/collaborators/${userId}/nudge`),
      archive: (id: string, keepMarks?: boolean) => request<{ success: boolean; message: string }>('POST', `/tasks/${id}/archive`, { keep_marks: keepMarks === true }),
      unarchive: (id: string) => request<{ success: boolean; message: string }>('POST', `/tasks/${id}/unarchive`),
      permanentDelete: (id: string, keepMarks?: boolean) => request<{ success: boolean; message: string }>('DELETE', `/tasks/${id}/permanent${keepMarks ? '?keep_marks=true' : ''}`),
      listArchived: (params?: { department_id?: string; q?: string }) =>
        request<any[]>('GET', `/tasks/archived${qs(params)}`),
      requestAction: (id: string, actionType: 'archive' | 'delete' | 'convert_to_call' | 'finish_date', reason?: string, keepMarks?: boolean, finishedOn?: string) =>
        request<TaskActionRequest>('POST', `/tasks/${id}/action-requests`, { action_type: actionType, reason, keep_marks: keepMarks === true ? true : undefined, finished_on: finishedOn }),
      getActionRequest: (id: string) =>
        request<TaskActionRequest | null>('GET', `/tasks/${id}/action-request`),
      listPendingActionRequests: () =>
        request<TaskActionRequest[]>('GET', '/tasks/action-requests/pending'),
      decideActionRequest: (id: string, decision: 'approved' | 'rejected', reviewerNote?: string, keepMarks?: boolean) =>
        request<{ success: boolean; decision: string }>('POST', `/tasks/action-requests/${id}/decide`, { decision, reviewer_note: reviewerNote, keep_marks: keepMarks }),
      /** Timesheet — aggregated time-log summary per task (one row per task). Role-scoped automatically. */
      timesheetRows: (params?: { department_id?: string; from?: string; to?: string; user_id?: string; team?: '1' }) =>
        request<{
          id: string;
          title: string;
          assignee_id: string | null;
          assignee_name: string | null;
          assignee_email: string | null;
          department_id: string | null;
          department_name: string | null;
          status: { id: string; label: string; color: string | null; category: string } | null;
          priority: { id: string; label: string; color: string | null } | null;
          start_date: string | null;
          due_date: string | null;
          created_at: string;
          completed_at?: string | null;
          estimate_unit: string | null;
          parent_title?: string | null;
          is_mine?: boolean;
          is_group?: boolean;
          is_overdue?: boolean;
          effective_due_date?: string | null;
          parent_task_id?: string | null;
          total_logged_minutes: number;
        }[]>('GET', `/tasks/timesheet${qs(params)}`),
      /** Per-employee drilldown — all tasks + expanded time-log entries for one user. */
      employeeTimesheetDetail: (userId: string, params?: { department_id?: string; from?: string; to?: string }) =>
        request<{
          id: string;
          title: string;
          description: string | null;
          assignee_id: string | null;
          assignee_name: string | null;
          assignee_email: string | null;
          department_name: string | null;
          status: { id: string; label: string; color: string | null; category: string } | null;
          priority: { id: string; label: string; color: string | null } | null;
          start_date: string | null;
          due_date: string | null;
          created_at: string;
          completed_at?: string | null;
          effort_estimate_minutes: number | null;
          total_logged_minutes: number;
          time_logs: { id: string; minutes: number; note: string | null; logged_at: string; created_at: string }[];
        }[]>('GET', `/tasks/timesheet/employee/${encodeURIComponent(userId)}${qs(params)}`),
    },
    approvalSteps: {
      decide: (id: string, decision: 'approved' | 'rejected', comment?: string) =>
        request<ApprovalStep>('POST', `/approval-steps/${id}/decide`, { decision, comment }),
    },
    slaPolicies: {
      list: (departmentId?: string, includeInactive?: boolean) =>
        request<SLAPolicy[]>('GET', `/sla-policies${qs({ department_id: departmentId, include_inactive: includeInactive ? 'true' : undefined })}`),
      summary: () => request<any>('GET', '/sla-policies/summary'),
      create: (data: Omit<SLAPolicy, 'id' | 'is_active' | 'created_at' | 'updated_at'>) => request<SLAPolicy>('POST', '/sla-policies', data),
      update: (id: string, data: Partial<SLAPolicy>) => request<SLAPolicy>('PATCH', `/sla-policies/${id}`, data),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/sla-policies/${id}`),
    },
    comments: {
      edit: (id: string, body: string) => request<TaskComment>('PATCH', `/comments/${id}`, { body }),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/comments/${id}`),
    },
    notifications: {
      list: (unreadOnly?: boolean) => request<Notification[]>('GET', `/notifications${qs({ unread: unreadOnly ? 'true' : undefined })}`),
      markRead: (id: string) => request<{ success: boolean }>('PATCH', `/notifications/${id}/read`),
      markAllRead: () => request<{ success: boolean }>('PATCH', '/notifications/read-all'),
      clear: (id: string) => request<{ success: boolean }>('PATCH', `/notifications/${id}/clear`),
      clearAll: (onlyRead = false) => request<{ success: boolean; cleared: number }>('PATCH', `/notifications/clear-all${onlyRead ? '?only_read=true' : ''}`),
      webPushTest: () => request<{ phone: number }>('POST', '/notifications/web-push/test'),
      /** The phone app tells the server how to reach it (a Firebase Cloud Messaging token). */
      registerDevice: (device: { token: string; platform: 'android' | 'ios'; app_version?: string }) => request<{ success: boolean }>('POST', '/notifications/devices', device),
      unregisterDevice: (token: string) => request<{ success: boolean }>('POST', '/notifications/devices/unregister', { token }),
    },
    dashboards: {
      personal: () => request<Record<string, unknown>>('GET', '/dashboards/personal'),
      reviewQueue: () => request<{ id: string; title: string; parent_title?: string | null; assignee_name: string | null; priority: string | null; priority_color: string | null; submitted_at: string }[]>('GET', '/dashboards/review-queue'),
      department: (departmentId: string) => request<Record<string, unknown>>('GET', `/dashboards/department${qs({ department_id: departmentId })}`),
      team: (departmentId?: string) => request<Record<string, unknown>>('GET', `/dashboards/team${qs({ department_id: departmentId })}`),
    },
    timesheet: {
      /** Hours a day on average for these people: on one task, and in all. */
      /** The team page: per person, hours on tasks and calls, days worked, hours a day, and the longest / shortest tasks. */
      team: (ids: string[], from?: string, to?: string) => request<TimesheetTeam>('GET', `/timesheet/team${qs({ ids: ids.join(','), from, to })}`),
      averages: (ids: string[], from?: string, to?: string) => request<{ user_id: string; per_task_day_minutes: number; per_day_minutes: number; days_worked: number }[]>('GET', `/timesheet/averages${qs({ ids: ids.join(','), from, to })}`),
      /** One person's work day by day: tasks, hours on the clock, calls and the score for the period. */
      forUser: (userId: string, from: string, to: string) => request<TimesheetOverview>('GET', `/timesheet/users/${userId}${qs({ from, to })}`),
    },
    leave: {
      mine: () => request<{ id: string; from_date: string; to_date: string; note: string | null }[]>('GET', '/leave/mine'),
      tell: (body: { from_date: string; to_date: string; note?: string }) => request<{ id: string }>('POST', '/leave', body),
      cancel: (id: string) => request<{ success: boolean }>('DELETE', `/leave/${id}`),
    },
    recognition: {
      forUser: (userId: string, range?: { start: string; end: string }) => request<Recognition>('GET', `/recognition/${userId}${range ? `?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}` : ''}`),
      give: (toUserId: string, message: string, taskId?: string) => request<{ id: string }>('POST', '/recognition/kudos', { to_user_id: toUserId, message, task_id: taskId }),
    },
    assistant: {
      chat: (messages: { role: 'user' | 'assistant'; text: string }[]) => request<{ answer: string }>('POST', '/assistant/chat', { messages }),
    },
    whatsNew: {
      get: () => request<WhatsNew>('GET', '/whats-new'),
      seen: () => request<{ seen: string | null }>('POST', '/whats-new/seen'),
    },
    declinedRequests: {
      list: () => request<DeclinedRequest[]>('GET', '/declined-requests'),
      approve: (kind: DeclinedRequest['kind'], id: string, note?: string) => request<unknown>('POST', `/declined-requests/${kind}/${id}/approve`, { note }),
    },
    requestReminders: {
      mine: () => request<MyRequest[]>('GET', '/request-reminders/mine'),
      remind: (kind: MyRequestKind, id: string) => request<{ reminded: number }>('POST', '/request-reminders', { kind, id }),
    },
    scorecards: {
      me: (start: string, end: string) => request<Scorecard>('GET', `/scorecards/me${qs({ start, end })}`),
      forUser: (userId: string, start: string, end: string) =>
        request<Scorecard>('GET', `/scorecards/users/${userId}${qs({ start, end })}`),
      leaderboard: (departmentId: string, start: string, end: string) =>
        request<LeaderboardEntry[]>('GET', `/scorecards/leaderboard${qs({ department_id: departmentId, start, end })}`),
      getConfig: () => request<ScorecardConfig>('GET', '/scorecards/config'),
      gaps: () => request<{ total: number; items: { task_id: string; title: string; person: string; reason: string; kind: string; suggested_finish_date: string | null; fix: string }[] }>('GET', '/scorecards/gaps'),
      updateConfig: (weights: ScorecardWeights, settings?: ScorecardSettings) => request<ScorecardConfig>('PATCH', '/scorecards/config', { weights, settings }),
    },
    integrationSettings: {
      get: (key: string) => request<Record<string, unknown>>('GET', `/integration-settings/${key}`),
      upsert: (key: string, config: Record<string, unknown>, secret?: string) =>
        request('PUT', `/integration-settings/${key}`, { config, secret }),
      test: (key: string) => request<{ success: boolean; message: string }>('POST', `/integration-settings/${key}/test`),
    },
    organization: {
      get: () => request<Record<string, unknown> | null>('GET', '/organization-settings'),
      update: (data: Record<string, unknown>) => request('PATCH', '/organization-settings', data),
    },
    // v1.2
    reportMetrics: {
      list: () =>
        request<{ metrics: ReportMetricDefinition[]; dimensions: readonly ReportDimension[]; chart_types: readonly ReportChartType[] }>(
          'GET',
          '/report-metrics',
        ),
    },
    reports: {
      list: () => request<SavedReport[]>('GET', '/reports'),
      get: (id: string) => request<SavedReport>('GET', `/reports/${id}`),
      create: (data: { name: string; config: ReportConfig; visibility?: SavedReport['visibility']; shared_with_role_ids?: string[] }) =>
        request<SavedReport>('POST', '/reports', data),
      update: (id: string, data: Partial<{ name: string; config: ReportConfig; visibility: SavedReport['visibility']; shared_with_role_ids: string[] }>) =>
        request<SavedReport>('PATCH', `/reports/${id}`, data),
      remove: (id: string) => request<{ success: boolean }>('DELETE', `/reports/${id}`),
      preview: (config: ReportConfig) => request<ReportRunResult[]>('POST', '/reports/preview', { config }),
      run: (id: string) => request<ReportRunResult[]>('GET', `/reports/${id}/run`),
      exportSaved: (id: string, format: ReportExportFormat) => requestBlob('GET', `/reports/${id}/export?format=${format}`),
      exportPreview: (config: ReportConfig, format: ReportExportFormat) =>
        requestBlob('POST', `/reports/preview/export?format=${format}`, { config }),
    },
    reportSchedules: {
      list: (reportId: string) => request<ReportSchedule[]>('GET', `/reports/${reportId}/schedules`),
      create: (
        reportId: string,
        data: Omit<ReportSchedule, 'id' | 'saved_report_id' | 'is_active' | 'last_run_at'>,
      ) => request<ReportSchedule>('POST', `/reports/${reportId}/schedules`, data),
      update: (reportId: string, scheduleId: string, data: Partial<Omit<ReportSchedule, 'id' | 'saved_report_id' | 'last_run_at'>>) =>
        request<ReportSchedule>('PATCH', `/reports/${reportId}/schedules/${scheduleId}`, data),
      remove: (reportId: string, scheduleId: string) => request<{ success: boolean }>('DELETE', `/reports/${reportId}/schedules/${scheduleId}`),
    },
    bugReports: {
      /** Submit a bug report. Any authenticated user can call this. Reports stored in DB only. */
      submit: (description: string, pageUrl?: string, screenshotBase64?: string) =>
        request<{ success: boolean; message: string }>('POST', '/bug-reports', {
          description,
          page_url: pageUrl,
          screenshot_base64: screenshotBase64,
        }),
      /** List all bug reports — admin only (user.manage permission required). */
      list: () => request<unknown[]>('GET', '/bug-reports'),
      screenshot: (id: string) => request<{ screenshot_base64: string | null }>('GET', `/bug-reports/${id}/screenshot`),
      /** Mark a report fixed (or reopen it) — admin only. */
      resolve: (id: string, resolved: boolean) => request<{ success: boolean }>('PATCH', `/bug-reports/${id}/resolve`, { resolved }),
    },
    systemHealth: {
      /** A problem seen in this browser (everyone's browser reports; only admins read). */
      report: (events: { kind: 'error' | 'render' | 'rejection' | 'request' | 'slow'; message: string; stack?: string; page?: string; route?: string; component_stack?: string; status?: number; duration_ms?: number; release?: string; request_id?: string; breadcrumbs?: string[] }[]) =>
        request<{ accepted: number }>('POST', '/system-health/client-errors', { events }),
      overview: () => request<SystemOverview>('GET', '/system-health/overview'),
      aiUsage: () => request<AiUsage>('GET', '/system-health/ai-usage'),
      issues: (p: { status?: string; severity?: string; source?: string; q?: string; days?: string; page?: string }) =>
        request<{ total: number; page: number; page_size: number; issues: SystemIssueRow[] }>('GET', `/system-health/issues${qs(p)}`),
      issue: (id: string) => request<SystemIssueDetail>('GET', `/system-health/issues/${id}`),
      setStatus: (id: string, status: string, note?: string) => request<{ id: string; status: string }>('PATCH', `/system-health/issues/${id}/status`, { status, note }),
      analyse: (id: string) => request<{ analysis: unknown; budget: { used: number; limit: number; left: number } }>('POST', `/system-health/issues/${id}/analyze`),
      checks: () => request<{ latest: SystemCheckRun | null; history: { id: string; started_at: string; duration_ms: number; ok: boolean; trigger: string; release: string | null; failed: string[]; warned: string[] }[] }>('GET', '/system-health/checks'),
      runChecks: () => request<SystemCheckRun>('POST', '/system-health/checks/run'),
      performance: (hours = 24) => request<SystemPerformance>('GET', `/system-health/performance?hours=${hours}`),
      sendDigest: () => request<{ sent: boolean; people: number; headline: string; summary: string }>('POST', '/system-health/digest/send'),
      assistantSummary: (days = 7) => request<AssistantSummary>('GET', `/system-health/assistant/log/summary?days=${days}`),
      assistantLog: (p: { outcome?: string; review?: string; q?: string; days?: string; page?: string }) =>
        request<{ total: number; page: number; page_size: number; items: AssistantLogItem[] }>('GET', `/system-health/assistant/log${qs(p)}`),
      teach: (id: string, kind: string, alias: string, targetId: string) => request<{ alias: EntityAliasRow; closed: number }>('POST', `/system-health/assistant/log/${id}/teach`, { kind, alias, target_id: targetId }),
      reviewAnswer: (id: string, review: 'left' | 'fixed' | 'open', note?: string) => request<{ success: boolean }>('POST', `/system-health/assistant/log/${id}/review`, { review, note }),
      aliases: () => request<EntityAliasRow[]>('GET', '/system-health/aliases'),
      addAlias: (kind: string, alias: string, targetId: string) => request<EntityAliasRow>('POST', '/system-health/aliases', { kind, alias, target_id: targetId }),
      removeAlias: (id: string) => request<{ success: boolean }>('DELETE', `/system-health/aliases/${id}`),
      aliasTargets: (kind: string, q: string) => request<{ id: string; label: string; sublabel?: string; avatar_url?: string | null }[]>('GET', `/system-health/alias-targets${qs({ kind, q })}`),
    },
  };
}

function qs(params?: Record<string, string | undefined>): string {
  if (!params) return '';
  const entries = Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][];
  if (!entries.length) return '';
  return `?${new URLSearchParams(entries).toString()}`;
}

export type ApiClient = ReturnType<typeof createApiClient>;

export interface TimesheetTeamPerson {
  user_id: string;
  name: string;
  email: string;
  department_name: string | null;
  task_minutes: number;
  call_minutes: number;
  calls: number;
  total_minutes: number;
  days_worked: number;
  per_day_minutes: number;
  /** True when today is the only day worked, so the average includes a part day. */
  per_day_days: number;
  per_day_counts_today: boolean;
  busiest_day: { date: string; minutes: number } | null;
  tasks: { task_id: string; title: string; parent_title: string | null; status_label: string; minutes: number; days: number; marks_month: string | null; marks_elsewhere: boolean }[];
}

export interface TimesheetTeam {
  from: string;
  to: string;
  today: string;
  people: TimesheetTeamPerson[];
}

export interface TimesheetDayTask {
  parent_id?: string | null;
  task_id: string;
  title: string;
  parent_title: string | null;
  status_label: string;
  status_category: string;
  unit: 'hours' | 'days' | null;
  minutes: number;
  sessions: { id: string; minutes: number; note: string | null; logged_at: string }[];
  /** How we know the task was worked on this day: the clock, its status history, or (for old finished tasks) its planned dates. */
  source: 'clock' | 'status' | 'planned';
  note: string | null;
}

export interface TimesheetOverview {
  user: { id: string; name: string; email: string; department_id: string; department_name: string | null };
  range: { from: string; to: string };
  working_hours: string;
  can_edit: boolean;
  is_admin: boolean;
  totals: {
    logged_minutes: number;
    tasks_worked: number;
    hours_tasks: number;
    day_tasks: number;
    calls: number;
    call_minutes: number;
    working_days: number;
    days_with_work: number;
    days_without_work: number;
  };
  running_timer: { task_id: string; title: string; started_at: string } | null;
  score: {
    overall_score: number;
    marks_total: number;
    task_marks: number;
    call_marks: number;
    progress_marks: number | null;
    completion_marks: number | null;
    waiting_marks: number;
    provisional: boolean;
    flags: { key: string; text: string }[];
  } | null;
  days: {
    date: string;
    weekday: string;
    is_working_day: boolean;
    is_holiday: boolean;
    is_future: boolean;
    logged_minutes: number;
    tasks: TimesheetDayTask[];
    calls: { id: string; customer_name: string; duration_minutes: number; description: string | null; details_pending: boolean }[];
    call_minutes: number;
  }[];
  tasks: {
    task_id: string;
    title: string;
    parent_title: string | null;
    status_label: string;
    status_category: string;
    unit: 'hours' | 'days' | null;
    estimate_minutes: number | null;
    start_date: string | null;
    due_date: string | null;
    days_worked: number;
    minutes: number;
    logged_total_minutes: number;
  }[];
}

/** Calls counted per person and per day for a period (shown beside task hours, never added into them). */
export interface CallsSummary {
  total_calls: number;
  total_minutes: number;
  by_person: { owner_id: string; owner_name: string; owner_email: string; department_name: string; calls: number; minutes: number; pending_details: number }[];
  by_day: { date: string; calls: number; minutes: number; customers: string[] }[];
}

export type MyRequestKind = 'task_action' | 'time' | 'call_change' | 'marks' | 'review' | 'subtask_change';

/** Something this person asked for that is still waiting for a higher role, and when it can be reminded. */
export interface MyRequest {
  kind: MyRequestKind;
  id: string;
  task_id: string | null;
  title: string;
  what: string;
  requested_at: string;
  last_reminded_at: string | null;
  remind_at: string;
  can_remind: boolean;
}

/** A task whose marks wait for a manager's decision (finished with no recorded work, or entered for past dates). */
export interface PendingMarksTask {
  id: string;
  title: string;
  start_date: string | null;
  due_date: string | null;
  completed_at: string | null;
  marks_pending_reason: 'no_work' | 'past_dates' | 'under_plan' | null;
  marks_requested_at: string | null;
  /** 'pending' while waiting; 'rejected' is listed for admins only, who can still give the marks. */
  marks_status: 'pending' | 'rejected';
  marks_decision_note: string | null;
  estimate_value: number | null;
  estimate_unit: string | null;
  assignee: { id: string; full_name: string } | null;
  status: { label: string; category: string };
  parent_task: { title: string; is_group: boolean } | null;
}

/** A request that was declined and that an admin can still approve. */
export interface DeclinedRequest {
  kind: 'action' | 'time' | 'approval' | 'call_change' | 'marks' | 'subtask_change';
  id: string;
  label: string;
  title: string;
  requester: string | null;
  detail: string | null;
  decided_by: string | null;
  decided_at: string | null;
  reason: string | null;
  task_id: string | null;
}

/** A request to change a subtask's dates or owner, waiting for a manager. */
export interface ChangeRequestItem {
  id: string;
  task_id: string;
  task_title: string;
  parent_title: string | null;
  parent_due_date: string | null;
  requester: string | null;
  note: string;
  current_start_date: string | null;
  current_due_date: string | null;
  current_owner: string | null;
  proposed_start_date: string | null;
  proposed_due_date: string | null;
  proposed_owner: string | null;
  current_unit: string | null;
  current_hours: number | null;
  proposed_unit: string | null;
  proposed_hours: number | null;
  /** A subtask only: its bonus in percent of the main task's marks now and with the new dates; raises_bonus when the new dates earn more. */
  bonus_old_pct?: number | null;
  bonus_new_pct?: number | null;
  raises_bonus?: boolean;
  created_at: string;
}

/** What a task is worth in marks (before it exists, or while it runs). */
export interface MarksWorth {
  worth: number;
  base_marks: number;
  days: number;
  marks_per_day: number;
  daily_share_pct: number;
  priority_bonus_pct: number;
  priority_bonus_marks: number;
  late_deduction: number;
  late_deduction_pct: number;
  subtask_bonus_each: number;
  subtask_bonus_cap: number;
}
export interface MarksTracker extends MarksWorth {
  earned: number;
  earned_by: { user_id: string; name: string; marks: number }[];
  waiting_for_approval: boolean;
  refused: boolean;
  /** The task is finished: nothing more will be added. */
  finished: boolean;
  /** Marks above its worth (for finishing on time). */
  bonus: number;
  /** Marks below its worth, and why (late, over its time, reopened ...). */
  reduced: number;
  notes: string[];
  on_time_bonus_pct: number;
}

export interface AttentionItem { label: string; detail: string; link: string | null }
export interface AttentionSection { key: string; title: string; tone: 'red' | 'amber' | 'blue'; count: number; hint: string; items: AttentionItem[] }
export interface AttentionResult { scope: 'org' | 'team' | 'self'; sections: AttentionSection[] }
export interface Finding {
  kind: string;
  severity: 'warn' | 'info';
  person: { id: string; name: string } | null;
  task: { id: string; title: string } | null;
  detail: string;
  fix: string;
  fixed_by: 'owner' | 'manager';
}
export interface DataQualityResult { scope: 'org' | 'team' | 'self'; total: number; counts: Record<string, number>; findings: Finding[] }
export interface TeamHealth {
  scope: 'org' | 'team';
  parallel_load: { person_id: string; name: string; in_progress: number; heavy: boolean }[];
  plan_accuracy: { person_id: string; name: string; finished: number; on_time_pct: number; plan_accuracy_pct: number }[];
  response_times: { person_id: string; name: string; answered: number; median_hours: number | null; slowest_hours: number | null }[];
}
export interface Recognition {
  on_time_streak: number;
  badges: { key: string; label: string; detail: string }[];
  kudos: { id: string; from: string; message: string; task_id: string | null; task_title: string | null; by_manager: boolean; created_at: string }[];
  kudos_total: number;
  can_give: boolean;
  /** True when the viewer is a manager, head or administrator for this person: their thanks are shown as appreciation from leadership. */
  giver_is_leader: boolean;
  /** The person's recently finished tasks, so appreciation can be tied to a task. */
  recent_tasks: { id: string; title: string; finished_at: string | null }[];
}
export interface WhatsNew {
  releases: { id: string; date: string; title: string; items: { title: string; text: string; audience: 'all' | 'managers' }[] }[];
  /** Everything Pulse can do, grouped, in simple words (kept up to date with every change). */
  features: { title: string; items: { title: string; text: string; audience: 'all' | 'managers' }[] }[];
  seen: string | null;
  unread: string[];
}

export interface ActivityItem {
  id: string;
  occurred_at: string;
  user_id: string | null;
  user_name: string | null;
  kind: 'click' | 'page' | 'api' | 'auth' | 'history';
  action: string;
  path: string | null;
  target: string | null;
  method: string | null;
  status: number | null;
  duration_ms: number | null;
  detail: Record<string, unknown> | null;
  ip: string | null;
  user_agent: string | null;
}
export interface ActivityPage { total: number; page: number; limit: number; items: ActivityItem[] }
