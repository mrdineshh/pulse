const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined): value is string {
  return !!value && UUID.test(value);
}

/** "Pulse Integration — Phase 2!" → "pulse-integration-phase-2". */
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

interface TaskLike {
  id: string;
  title?: string | null;
  parent_title?: string | null;
  parent_task?: { title?: string | null } | null;
  parentTask?: { title?: string | null } | null;
}

/** Names that are already pages of their own under /tasks: a task called this gets "-task" added to its address. */
const RESERVED = new Set(['board', 'timeline', 'timesheet', 'subtasks', 'new']);
export const taskSlug = (title: string | null | undefined) => {
  const s = slugify(title);
  return RESERVED.has(s) ? `${s}-task` : s;
};

/**
 * Page address of a task: just its name, /tasks/pulse-integration, and a subtask sits under its main task,
 * /tasks/pulse-integration/building-the-app. No number, id or code is shown. When several tasks share a name, links made inside
 * Pulse carry the exact task in the browser history (see taskState); a link copied to someone opens the newest of them.
 * Without a title the uuid is used, and the page swaps in the name as soon as the task loads.
 */
export function taskPath(task: TaskLike, suffix = ''): string {
  // a link built from a missing id must never become /tasks/undefined
  if (!task?.id) return '/tasks';
  const slug = taskSlug(task.title);
  if (!slug) return `/tasks/${task.id}${suffix}`;
  const parentTitle = task.parent_task?.title ?? task.parentTask?.title ?? task.parent_title ?? null;
  const parentSlug = parentTitle ? taskSlug(parentTitle) : '';
  return `/tasks/${parentSlug ? `${parentSlug}/` : ''}${slug}${suffix}`;
}

/** The hidden part of a task link: which exact task was clicked, kept in the browser history (not in the address). */
export function taskState(task: { id?: string | null; title?: string | null } | null | undefined): { taskId: string } | undefined {
  return task?.id ? { taskId: task.id } : undefined;
}
