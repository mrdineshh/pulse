import { Navigate } from 'react-router-dom';
import { TaskRoute } from '../../features/tasks/TaskRoute';

/** Subtasks live on the main task's own page now; old links to the separate list land there. */
export function SubtasksPage() {
  return <TaskRoute suffix="/subtasks">{(id) => <Navigate to={`/tasks/${id}#subtasks`} replace />}</TaskRoute>;
}
