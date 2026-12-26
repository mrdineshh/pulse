import {
  AlertTriangle, Bell, Calendar, Check, Clock, Eye, Inbox, LayoutDashboard, Play, Shield, Users, Zap,
  type LucideIcon,
} from 'lucide-react';

export type AdminGroup = 'People' | 'Work' | 'System';

export interface AdminSection {
  to: string;
  title: string;
  icon: LucideIcon;
  /** pastel tone of its tile, the same on the overview and in the side menu */
  tone: string;
  group: AdminGroup;
  description: string;
}

export const ADMIN_GROUPS: { title: AdminGroup; tone: string }[] = [
  { title: 'People', tone: 'blue' },
  { title: 'Work', tone: 'violet' },
  { title: 'System', tone: 'teal' },
];

/** Every area of the Admin Console, in the one order used everywhere (overview, side menu). */
export const ADMIN_SECTIONS: AdminSection[] = [
  { to: '/admin/users',          group: 'People', tone: 'blue',   title: 'Users',                  icon: Users,     description: 'Invite, deactivate and give roles to people.' },
  { to: '/admin/departments',    group: 'People', tone: 'teal',   title: 'Departments',            icon: LayoutDashboard, description: 'Department structure, heads and members.' },
  { to: '/admin/roles',          group: 'People', tone: 'violet', title: 'Roles and Permissions',    icon: Shield,    description: 'What each role may do.' },
  { to: '/admin/org-tree',       group: 'People', tone: 'amber',  title: 'Org tree',               icon: Users,   description: 'Who reports to whom.' },
  { to: '/admin/workflows',      group: 'Work',   tone: 'blue',   title: 'Workflows',              icon: Play,   description: 'Stages, moves and approval gates.' },
  { to: '/admin/priorities',     group: 'Work',   tone: 'coral',  title: 'Priorities and Fields',    icon: Zap,    description: 'Priority levels and custom fields.' },
  { to: '/admin/sla',            group: 'Work',   tone: 'sky',    title: 'SLA Policies',           icon: Clock,     description: 'Time targets by priority.' },
  { to: '/admin/organization',   group: 'Work',   tone: 'green',  title: 'Organisation Settings',  icon: Calendar, description: 'Profile, holidays, on-hold reasons and score weights.' },
  { to: '/admin/archived-tasks', group: 'Work',   tone: 'rose',   title: 'Archived Tasks',         icon: Inbox,   description: 'Restore or delete archived tasks.' },
  { to: '/admin/integrations',   group: 'System', tone: 'violet', title: 'Integrations',           icon: Zap,      description: 'Outgoing e-mail.' },
  { to: '/admin/access-log',     group: 'System', tone: 'teal',   title: 'Access History',         icon: Eye,   description: 'Every page, change and sign-in with its time.' },
  { to: '/admin/notify',         group: 'System', tone: 'amber',  title: 'Notify',                 icon: Bell,  description: 'Send a notice to people.' },
  { to: '/admin/bug-reports',    group: 'System', tone: 'coral',  title: 'Bug Reports',            icon: AlertTriangle,       description: 'Problems reported by the team.' },
  { to: '/admin/system-health',  group: 'System', tone: 'green',  title: 'System Health',          icon: Check, description: 'Errors, self-checks, speed and the assistant.' },
];

/** The section a path belongs to (the most specific match wins, so Workflows is not "Organization Settings"). */
export function sectionForPath(pathname: string): AdminSection | undefined {
  const clean = pathname.replace(/\/+$/, '');
  return [...ADMIN_SECTIONS]
    .sort((a, b) => b.to.length - a.to.length)
    .find((s) => clean === s.to || clean.startsWith(s.to + '/'));
}
