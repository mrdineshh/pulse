/**
 * Several people on one task, in one of two ways: a group project (everyone works on it together, one status) or collaborators (one after
 * another, each with their own days). Tasks shared before 1 Dec 2026 are "turns": the task's days are split by who worked them.
 */

export type CollaboratorStatus = 'invited' | 'accepted' | 'declined' | 'left';
export type WorkMode = 'group' | 'relay' | 'turns';
export type CollaboratorPartState = 'waiting' | 'active' | 'done';

export interface TaskCollaborator {
  user_id: string;
  user: { id: string; full_name: string; email: string; avatar_url: string | null };
  /** Order of turns, starting at 1 (the owner). */
  position: number;
  status: CollaboratorStatus;
  part: CollaboratorPartState;
  is_owner: boolean;
  /** What this person will do on the task. */
  part_description: string | null;
  planned_start: string | null;
  planned_end: string | null;
  started_at: string | null;
  finished_at: string | null;
  /** Time they logged during their turn. */
  minutes_logged: number;
  /** What their part was measured in (saved when they handed over): 'days' or 'hours' (hours per day, see estimate_value). */
  estimate_unit?: string | null;
  estimate_value?: number | null;
  responded_at: string | null;
  /** Group project: the day they came onto it, and (once taken off) the day they left. */
  joined_on?: string | null;
  left_on?: string | null;
  /** Collaborators: working days in their own part, and its days (days task) or hours a day (hours task). */
  part_days?: number | null;
  part_estimate?: number | null;
  /** Group project planned in hours: their clock is running now. */
  timer_running?: boolean;
}

export interface TaskCollaboration {
  /** How the task is shared now (null: one person). */
  work_mode?: WorkMode | null;
  can_add_members?: boolean;
  can_remove_members?: boolean;
  /** Collaborators: the next person has not accepted yet, so the current one cannot hand over. */
  waiting_for_answer?: string | null;
  collaborated: boolean;
  collaborators: TaskCollaborator[];
  can_invite: boolean;
  my_part: { status: CollaboratorStatus; part: CollaboratorPartState; is_owner: boolean } | null;
  can_finish_part: boolean;
  /** Who gets the task when the current part is finished (null when nobody is waiting). */
  next_up?: string | null;
  can_manage: boolean;
}

export interface CollaboratorInvite {
  task_id: string;
  task_title: string;
  due_date: string | null;
  department: string;
  invited_by: string;
  invited_at: string;
  part_description: string | null;
}

/** The short collaborator summary that comes with every task in a list. */
export interface TaskListCollaborator {
  user_id: string;
  full_name: string;
  status: CollaboratorStatus;
  part: CollaboratorPartState;
}
