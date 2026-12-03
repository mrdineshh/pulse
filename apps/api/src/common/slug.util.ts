/** "Pulse Integration — Phase 2!" becomes "pulse-integration-phase-2": the readable address of a task. */
export function slugify(text: string | null | undefined, maxLength = 60): string {
  const slug = (text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= maxLength) return slug;
  const cut = slug.slice(0, maxLength);
  return cut.slice(0, Math.max(cut.lastIndexOf('-'), 1)).replace(/-+$/, '');
}

/** Names that are already pages of their own under /tasks: a task called this gets "-task" added to its address. */
export const RESERVED_TASK_SLUGS = new Set(['board', 'timeline', 'timesheet', 'subtasks', 'new']);
