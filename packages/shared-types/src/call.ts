/** Customer calls — a log of calls with customers (separate from tasks). Shapes match GET /calls (snake_case). */

export interface CustomerCall {
  id: string;
  customer_name: string;
  /** YYYY-MM-DD, the day the call happened. */
  call_date: string;
  duration_minutes: number;
  description: string | null;
  department_id: string;
  department: { id: string; name: string };
  owner_id: string;
  owner: { id: string; full_name: string; email: string; avatar_url: string | null };
  /** True for calls converted from tasks until the owner has filled in what happened. */
  details_pending: boolean;
  converted_from_task_title: string | null;
  converted_at: string | null;
  created_at: string;
  /** What the signed-in person may do with this call right now. */
  can_fill_details: boolean;
  can_edit_directly: boolean;
  can_request_change: boolean;
  can_delete: boolean;
  pending_change: { id: string; proposed: CallProposedChange; reason: string | null; created_at: string } | null;
}

export interface CallProposedChange {
  customer_name?: string;
  call_date?: string;
  duration_minutes?: number;
  description?: string;
}

export interface CallChangeRequestItem {
  id: string;
  call_id: string;
  customer_name: string;
  requester: { id: string; full_name: string };
  proposed: CallProposedChange;
  reason: string | null;
  created_at: string;
  current: Required<CallProposedChange>;
}

export interface CallInput {
  customer_name: string;
  call_date: string;
  duration_minutes: number;
  description: string;
  department_id?: string;
  owner_id?: string;
}

/** A task or call dated more than two weeks back, waiting for a manager / admin to approve it. */
