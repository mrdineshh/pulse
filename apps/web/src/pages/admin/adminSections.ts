import {
  Building2, Shield, Users, Sliders, Target, Clock, BarChart3, Plug, Network, Archive, History, BellRing, Bug, HeartPulse,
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
  { to: '/admin/users',          group: 'People', tone: 'blue',   title: 'Users',                  icon: Users,     description: 'Invite, deactivate, and assign roles to team members.' },
  { to: '/admin/departments',    group: 'People', tone: 'teal',   title: 'Departments',            icon: Building2, description: 'Department structure, heads and member access.' },
  { to: '/admin/roles',          group: 'People', tone: 'violet', title: 'Roles & Permissions',    icon: Shield,    description: 'Define roles and grant or revoke permission keys.' },
  { to: '/admin/org-tree',       group: 'People', tone: 'amber',  title: 'Org tree',               icon: Network,   description: 'Who reports to whom; change reporting lines.' },
  { to: '/admin/workflows',      group: 'Work',   tone: 'blue',   title: 'Workflows',              icon: Sliders,   description: 'Statuses, transitions and approval gates.' },
  { to: '/admin/priorities',     group: 'Work',   tone: 'coral',  title: 'Priorities & Fields',    icon: Target,    description: 'Priority levels, badge colours and custom fields.' },
  { to: '/admin/sla',            group: 'Work',   tone: 'sky',    title: 'SLA Policies',           icon: Clock,     description: 'Response and resolution targets by priority.' },
  { to: '/admin/organization',   group: 'Work',   tone: 'green',  title: 'Organisation Settings',  icon: BarChart3, description: 'Profile and timezone, holidays, on-hold reasons and scorecard weights.' },
  { to: '/admin/archived-tasks', group: 'Work',   tone: 'rose',   title: 'Archived Tasks',         icon: Archive,   description: 'Restore archived tasks or delete them permanently.' },
  { to: '/admin/integrations',   group: 'System', tone: 'violet', title: 'Integrations',           icon: Plug,      description: 'Outgoing email (SMTP): the only integration.' },
  { to: '/admin/access-log',     group: 'System', tone: 'teal',   title: 'Access History',         icon: History,   description: 'Every page, change and sign-in with its date and time.' },
  { to: '/admin/notify',         group: 'System', tone: 'amber',  title: 'Notify',                 icon: BellRing,  description: 'Send a notice to people in the organisation.' },
  { to: '/admin/bug-reports',    group: 'System', tone: 'coral',  title: 'Bug Reports',            icon: Bug,       description: 'Problems reported by your team.' },
  { to: '/admin/system-health',  group: 'System', tone: 'green',  title: 'System Health',          icon: HeartPulse, description: 'Errors, self-checks, speed and the assistant.' },
];

/** The section a path belongs to (the most specific match wins, so Workflows is not "Organization Settings"). */
export function sectionForPath(pathname: string): AdminSection | undefined {
  const clean = pathname.replace(/\/+$/, '');
  return [...ADMIN_SECTIONS]
    .sort((a, b) => b.to.length - a.to.length)
    .find((s) => clean === s.to || clean.startsWith(s.to + '/'));
}
