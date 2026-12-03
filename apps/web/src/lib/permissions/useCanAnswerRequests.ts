import { usePermission } from './usePermission';

/**
 * Who has a requests page: people who decide other people's requests (a manager, a head of department or an admin, in the role they are
 * viewing as). Employees, Management and Viewers have none. Cosmetic only: the server decides what may be answered.
 */
export function useCanAnswerRequests(): boolean {
  const reviews = usePermission('task.review');
  const manages = usePermission('task.delete');
  return reviews || manages;
}
