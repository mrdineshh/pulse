import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';
import { isChunkLoadError, reloadForNewVersion } from '../lib/chunkReload';
import { reportClientError } from '../lib/errorReporter';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  /** Changing this (e.g. the current route) clears a caught error, so moving to another page recovers. */
  resetKey?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public override state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  /** A page that fails while it is changing (stale data for one frame) usually renders fine a moment later: try once, silently, before showing an error. */
  private autoRetried = false;

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary caught an error]:', error, errorInfo);
    reportClientError({ kind: 'render', message: error.message || 'A page failed to draw', stack: error.stack, component_stack: errorInfo.componentStack ?? undefined });
    if (isChunkLoadError(error)) {
      reloadForNewVersion();
      return;
    }
    if (!this.autoRetried) {
      this.autoRetried = true;
      this.setState({ hasError: false, error: null });
    }
  }

  public override componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey) this.autoRetried = false;
    if (this.state.hasError && prev.resetKey !== this.props.resetKey) this.setState({ hasError: false, error: null });
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  private handleGoHome = () => {
    window.location.href = '/';
  };

  public override render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="flex min-h-[50vh] flex-col items-center justify-center p-6 text-center animate-fade-in">
          <div className="w-full max-w-md rounded-2xl p-8" style={{ background: "var(--neu-bg)", border: "1px solid var(--line)", boxShadow: "var(--shadow-card)" }}>
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400">
              <AlertTriangle className="h-7 w-7" />
            </div>

            <h2 className="text-xl font-bold text-[color:var(--ink)]">
              Something went wrong
            </h2>
            <p className="mt-2 text-sm text-[color:var(--ink-3)]">
              {isChunkLoadError(this.state.error) ? "Pulse was updated. Reload to continue." : "This page hit an error. The rest of the app is fine."}
            </p>

            {this.state.error && (
              <div className="mt-4 overflow-hidden rounded-lg bg-[var(--surface-2)] p-3 text-left">
                <p className="font-mono text-xs text-red-600 dark:text-red-400 break-words">
                  {this.state.error.message || 'Unknown error'}
                </p>
              </div>
            )}

            <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                onClick={isChunkLoadError(this.state.error) ? () => window.location.reload() : this.handleReset}
                className="btn-primary w-full sm:w-auto gap-2"
              >
                <RefreshCw className="h-4 w-4" />
                Try Again
              </button>
              <button
                type="button"
                onClick={this.handleGoHome}
                className="btn-neu w-full sm:w-auto gap-2"
              >
                <Home className="h-4 w-4" />
                Dashboard
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
