import { LayoutDashboard, ListTodo, CalendarDays, Clock, Trophy, BarChart3, ShieldCheck, type LucideIcon } from 'lucide-react';

/**
 * The one list of places in the app. The desktop sidebar and the phone's bottom bar and "More" sheet are both drawn from it, so a page added
 * here shows up on both by itself. Never write a second menu anywhere else.
 */

/** What decides which places a person sees (the same rules the sidebar always used). */
export interface NavContext {
  viewOnly: boolean;
  showTimesheet: boolean;
  canViewReports: boolean;
  showAdmin: boolean;
}

export type NavGroup = 'Workspace' | 'Insights' | 'Organisation';

export interface NavItem {
  to: string;
  label: string;
  /** A shorter name for the narrow bottom bar, where "All Tasks" would not fit. */
  short?: string;
  icon: LucideIcon;
  group: NavGroup;
  /** On a phone the four lowest ranks that the person can see get a place on the bottom bar; the rest go under "More". */
  tabRank: number;
  visible: (ctx: NavContext) => boolean;
  isActive: (path: string) => boolean;
}

const isTaskDetail = (path: string) =>
  path.startsWith('/tasks/') && !path.startsWith('/tasks/board') && !path.startsWith('/tasks/timeline') && !path.startsWith('/tasks/timesheet');

const startsWith = (to: string) => (path: string) => path === to || path.startsWith(to + '/');

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Home', icon: LayoutDashboard, group: 'Workspace', tabRank: 1, visible: (c) => !c.viewOnly, isActive: (p) => p === '/' },
  { to: '/tasks', label: 'All Tasks', short: 'Tasks', icon: ListTodo, group: 'Workspace', tabRank: 2, visible: () => true, isActive: (p) => p === '/tasks' || isTaskDetail(p) },
  { to: '/tasks/timeline', label: 'Timeline', icon: CalendarDays, group: 'Workspace', tabRank: 5, visible: () => true, isActive: startsWith('/tasks/timeline') },
  { to: '/tasks/timesheet/employees', label: 'Timesheet', icon: Clock, group: 'Insights', tabRank: 3, visible: (c) => c.showTimesheet, isActive: (p) => p.startsWith('/tasks/timesheet') },
  { to: '/scorecard', label: 'Scorecard', icon: Trophy, group: 'Insights', tabRank: 4, visible: () => true, isActive: (p) => p.startsWith('/scorecard') },
  { to: '/reports', label: 'Reports', icon: BarChart3, group: 'Insights', tabRank: 6, visible: (c) => c.canViewReports, isActive: (p) => p.startsWith('/reports') },
  { to: '/admin', label: 'Admin', icon: ShieldCheck, group: 'Organisation', tabRank: 7, visible: (c) => c.showAdmin, isActive: (p) => p.startsWith('/admin') },
];

export function visibleNav(ctx: NavContext): NavItem[] {
  return NAV_ITEMS.filter((item) => item.visible(ctx));
}

/** The places that sit on the phone's bottom bar (in menu order) and the places that wait under "More". */
export function splitForPhone(items: NavItem[], tabCount = 4): { tabs: NavItem[]; more: NavItem[] } {
  const keep = new Set([...items].sort((a, b) => a.tabRank - b.tabRank).slice(0, tabCount).map((i) => i.to));
  return { tabs: items.filter((i) => keep.has(i.to)), more: items.filter((i) => !keep.has(i.to)) };
}
