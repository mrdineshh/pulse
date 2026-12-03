/**
 * How far back work can be recorded: a task, subtask or call can start (or take place) today or at most this many days before today. Past
 * that it cannot be added at all: there is no request, no approval and no exception for a person to ask for. If it was not logged in time, it
 * was not logged.
 */
export const PAST_ENTRY_WINDOW_DAYS = 2;
