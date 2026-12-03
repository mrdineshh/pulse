const KEY = 'pulse.chunkReloadAt';

/** True for the errors a browser throws when a page asks for a script file that a newer deploy has replaced. */
export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError|error loading dynamically/i.test(msg);
}

/**
 * Every deploy renames the app's script files, so a tab opened before the deploy can no longer load pages
 * it had not opened yet (Kanban, Timesheet, Reports…). Reload once, to pick up the new version — but never
 * in a loop if the problem is something else.
 */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* storage blocked: still try once */
  }
  window.location.reload();
  return true;
}
