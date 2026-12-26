import { Navigate } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader';
import { DeclinedRequests } from '../../features/tasks/DeclinedRequests';
import { RequestsToAnswer, useRequestsInbox } from '../../features/tasks/RequestsToAnswer';
import { useCanAnswerRequests } from '../../lib/permissions/useCanAnswerRequests';

/** Everything waiting for this person's answer, on its own page. The same list is also a tab on the profile page. */
export function RequestsPage() {
  return useCanAnswerRequests() ? <Body /> : <Navigate to="/" replace />;
}

function Body() {
  const { count } = useRequestsInbox();
  return (
    <div className="space-y-4">
      <PageHeader title="Requests" icon={<Inbox className="w-5 h-5" />} subtitle={count > 0 ? `${count} waiting for your answer` : 'Nothing is waiting for your answer'} />
      <RequestsToAnswer showEmpty />
      <DeclinedRequests />
    </div>
  );
}
