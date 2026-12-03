/** Is this person doing the task: its owner, or on it as part of a group project? (Works with a task from a list or from its own page.) */
export function isDoing(task: unknown, userId: string | null | undefined): boolean {
  const t = task as { assignee_id?: string | null; assignee?: { id?: string } | null; work_mode?: string | null; am_member?: boolean; collaborators?: { user_id: string; status: string }[] };
  if (!userId) return false;
  if ((t.assignee_id ?? t.assignee?.id) === userId || t.am_member) return true;
  return t.work_mode === 'group' && !!t.collaborators?.some((c) => c.user_id === userId && c.status === 'accepted');
}
