import { SEED_WORKFLOW_STATUSES } from '@taskapp/shared-types';

/** Status-key pairs that make up the standard transition graph for a freshly created workflow. */
export const STANDARD_TRANSITION_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['todo', 'in_progress'],
  ['todo', 'on_hold'],
  ['todo', 'cancelled'],
  ['in_progress', 'in_review'],
  ['in_progress', 'on_hold'],
  ['in_progress', 'blocked'],
  ['in_progress', 'todo'],
  ['in_progress', 'cancelled'],
  ['in_progress', 'done'],
  ['in_review', 'done'],
  ['in_review', 'todo'],
  ['in_review', 'in_progress'],
  ['in_review', 'on_hold'],
  ['in_review', 'cancelled'],
  ['on_hold', 'in_progress'],
  ['on_hold', 'todo'],
  ['on_hold', 'cancelled'],
  ['blocked', 'in_progress'],
  ['blocked', 'cancelled'],
  ['done', 'in_progress'],
  ['done', 'todo'],
  ['cancelled', 'todo'],
  ['cancelled', 'in_progress'],
];

export { SEED_WORKFLOW_STATUSES };
