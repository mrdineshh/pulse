/** When a task was On Hold, read from its status history, so a calendar can colour only those days. */
export interface HoldSpan { from: Date; to: Date | null }

export function holdSpans(
  events: { createdAt: Date; metadata: unknown }[], // status changes, oldest first
  holdStatusIds: ReadonlySet<string>,
  onHoldSince: Date | null, // set while it is On Hold now
  heldNow: boolean,
): HoldSpan[] {
  const spans: HoldSpan[] = [];
  let open: Date | null = null;
  for (const e of events) {
    const meta = (e.metadata ?? {}) as { to?: string; on_hold?: boolean };
    const holds = meta.on_hold === true || (!!meta.to && holdStatusIds.has(meta.to));
    if (holds) open ??= e.createdAt;
    else if (open) { spans.push({ from: open, to: e.createdAt }); open = null; }
  }
  // a hold set without a history line still counts from the day it began
  if (heldNow) { const from = open ?? onHoldSince; if (from) spans.push({ from, to: null }); }
  return spans;
}
