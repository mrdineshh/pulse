/** The only places an assistant button may open. Anything else in an answer is ignored, so an answer can never send someone somewhere unexpected. */
const ALLOWED = [
  /^\/$/,
  /^\/tasks(\?[a-z_=&0-9-]*)?$/i,
  /^\/tasks\/(board|timeline)$/,
  /^\/tasks\/timesheet\/employees(\/[0-9a-f-]{36})?$/i,
  /^\/tasks\/[0-9a-f-]{36}(\/subtasks)?$/i,
  /^\/notifications$/,
  /^\/scorecard(\/[0-9a-f-]{36})?$/i,
  /^\/reports(\/builder)?$/,
  /^\/settings(#requests)?$/,
  /^\/admin(\/[a-z-]+)?$/,
];
export const isAllowedAssistantPath = (path: string) => ALLOWED.some((r) => r.test(path));
