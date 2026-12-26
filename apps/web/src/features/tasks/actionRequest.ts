import { dayMonthYear } from '../../lib/locale';
export type ActionRequestType = 'archive' | 'delete' | 'convert_to_call' | 'finish_date';

/** "Archive", "Delete", "Convert to call" — for buttons and chips. */
export const ACTION_TITLE: Record<ActionRequestType, string> = { archive: 'Archive', delete: 'Delete', convert_to_call: 'Convert to call', finish_date: 'Finish date' };

/** "archive this task" — for sentences. */
export const ACTION_PHRASE: Record<ActionRequestType, string> = {
  archive: 'archive this task',
  delete: 'permanently delete this task',
  convert_to_call: 'convert this task to a customer call',
  finish_date: 'count this task as finished on an earlier date',
};

export const actionTitle = (t: string) => ACTION_TITLE[t as ActionRequestType] ?? t;
export const actionPhrase = (t: string) => ACTION_PHRASE[t as ActionRequestType] ?? t;

/** The reason of a request in plain words (a finish date request keeps its day inside the reason). */
export const requestReasonText = (reason: string) => reason.replace(/finished_on=(\d{4}-\d{2}-\d{2})/, (_, d: string) => `it really finished on ${dayMonthYear(new Date(d), true)}`);
