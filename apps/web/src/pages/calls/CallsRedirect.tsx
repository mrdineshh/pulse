import { Navigate, useSearchParams } from 'react-router-dom';

/** Calls now live inside All Tasks; old links and bookmarks to /calls land there. */
export function CallsRedirect() {
  const [params] = useSearchParams();
  const call = params.get('call');
  return <Navigate to={`/tasks?view=calls${call ? `&call=${call}` : ''}`} replace />;
}
