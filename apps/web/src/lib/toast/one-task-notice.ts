import { create } from 'zustand';
import { ApiError } from '@taskapp/api-client';

export interface OneTaskNotice {
  message: string;
  otherTask: { id: string; title: string; task_number?: number | null };
  /** The hold status of the other task's workflow, so it can be put on hold from the pop-up. */
  holdStatusId: string | null;
  /** Everything running in the other piece of work (a task and its subtasks), each with the status that puts it on hold. */
  holdTargets: { task_id: string; title: string; hold_status_id: string }[];
  assigneeIsYou: boolean;
  assigneeName: string | null;
  /** Starts the task again once the other one is on hold. */
  retry?: () => Promise<unknown>;
}

interface State {
  notice: OneTaskNotice | null;
  /** A started task tried to go back to To Do. */
  returnToTodo: { message: string } | null;
  show: (n: OneTaskNotice) => void;
  close: () => void;
  showReturnToTodo: (message: string) => void;
  closeReturnToTodo: () => void;
}

export const useOneTaskNoticeStore = create<State>((set) => ({
  notice: null,
  returnToTodo: null,
  show: (notice) => set({ notice }),
  close: () => set({ notice: null }),
  showReturnToTodo: (message) => set({ returnToTodo: { message } }),
  closeReturnToTodo: () => set({ returnToTodo: null }),
}));

/** The API errors that are explained in a pop-up instead of a passing toast. */
export function isExplainedInDialog(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'ANOTHER_TASK_IN_PROGRESS' || error.code === 'CANNOT_RETURN_TO_TODO');
}

/**
 * Shows the pop-up for "one task at a time" (a second task cannot be started) and "a started task cannot go back to To Do",
 * and says whether it did, so callers can fall back to a plain error toast. `retry` re-runs the refused move.
 */
export function showOneTaskNoticeIfApplicable(error: unknown, retry?: () => Promise<unknown>): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.code === 'CANNOT_RETURN_TO_TODO') {
    useOneTaskNoticeStore.getState().showReturnToTodo(error.message);
    return true;
  }
  if (error.code !== 'ANOTHER_TASK_IN_PROGRESS') return false;
  const d = (error.details ?? {}) as { other_task?: OneTaskNotice['otherTask']; hold_status_id?: string | null; hold_targets?: OneTaskNotice['holdTargets']; assignee_is_you?: boolean; assignee_name?: string | null };
  if (!d.other_task) return false;
  useOneTaskNoticeStore.getState().show({
    message: error.message,
    otherTask: d.other_task,
    holdStatusId: d.hold_status_id ?? null,
    holdTargets: d.hold_targets ?? (d.hold_status_id ? [{ task_id: d.other_task.id, title: d.other_task.title, hold_status_id: d.hold_status_id }] : []),
    assigneeIsYou: d.assignee_is_you !== false,
    assigneeName: d.assignee_name ?? null,
    retry,
  });
  return true;
}
