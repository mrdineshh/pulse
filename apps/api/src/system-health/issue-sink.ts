/**
 * The single door every part of the app uses to say "something went wrong". It never throws and never waits: a failure to report a failure
 * must not make things worse. The real recorder (IssuesService) plugs itself in when the app starts.
 */
export interface IssueReport {
  /** server | browser | request | job | assistant | slow | check */
  source: 'server' | 'browser' | 'request' | 'job' | 'assistant' | 'slow' | 'check';
  message: string;
  stack?: string | null;
  /** The API route (for example GET /api/v1/tasks/:id) or the page the person was on. */
  route?: string | null;
  page?: string | null;
  userId?: string | null;
  roleName?: string | null;
  requestId?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
  release?: string | null;
  context?: Record<string, unknown> | null;
}

type Recorder = (report: IssueReport) => void;
let recorder: Recorder | null = null;

export const issueSink = {
  attach(fn: Recorder) {
    recorder = fn;
  },
  report(report: IssueReport): void {
    try {
      recorder?.(report);
    } catch {
      /* reporting must never break the thing being reported */
    }
  },
};

/** Which build is running (the Cloud Run revision, or "local"). */
export const currentRelease = () => process.env.K_REVISION ?? 'local';
