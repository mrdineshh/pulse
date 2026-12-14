import { Link } from "react-router-dom";
import { CheckCircle2, Circle, ChevronRight, Users, Building2, Shield, KeyRound } from "lucide-react";
import { ADMIN_GROUPS, ADMIN_SECTIONS } from "./adminSections";
import { useDepartmentsAdmin, useRoles, usePermissionKeys, useUsersAdmin, useWorkflowsAdmin, useSLAPolicies } from "../../features/admin/hooks";
import { CountUp } from '../../components/ui/CountUp';

export function AdminHomePage() {
  const { data: departments } = useDepartmentsAdmin();
  const { data: roles }       = useRoles();
  const { data: users }       = useUsersAdmin();
  const { data: permissions } = usePermissionKeys();
  const { data: workflows }   = useWorkflowsAdmin();
  const { data: slaPolicies } = useSLAPolicies();

  const activeUsers   = (users as any[] | undefined)?.filter((u: any) => u.is_active).length ?? 0;
  const deptCount     = departments?.length  ?? 0;
  const roleCount     = roles?.length        ?? 0;
  const permCount     = permissions?.length  ?? 0;
  const workflowCount = (workflows   as any[] | undefined)?.length ?? 0;
  const slaCount      = (slaPolicies as any[] | undefined)?.length ?? 0;

  const checklist = [
    { label: "Create departments",  done: deptCount > 0,     to: "/admin/departments" },
    { label: "Set up roles",        done: roleCount > 0,     to: "/admin/roles" },
    { label: "Invite team members", done: activeUsers > 0,   to: "/admin/users" },
    { label: "Configure workflows", done: workflowCount > 0, to: "/admin/workflows" },
    { label: "Set SLA policies",    done: slaCount > 0,      to: "/admin/sla" },
  ];
  const completedCount = checklist.filter((c) => c.done).length;
  const pct = Math.round((completedCount / checklist.length) * 100);

  const quickStats = [
    { label: "Active users", value: activeUsers, to: "/admin/users",       icon: Users,    tone: "blue" },
    { label: "Departments",  value: deptCount,   to: "/admin/departments", icon: Building2, tone: "teal" },
    { label: "Roles",        value: roleCount,   to: "/admin/roles",       icon: Shield,   tone: "violet" },
    { label: "Permissions",  value: permCount,   to: "/admin/roles",       icon: KeyRound, tone: "amber" },
  ];

  return (
    <div className="space-y-4 animate-fade-in">
      {/* top: how far the set-up is, and the numbers */}
      <div className="space-y-4 min-w-0">
        <section className="neu-card">
          <div className="card-head">
            <h2>Set-up</h2>
            <span className={`chip ${pct === 100 ? "chip-green" : "chip-amber"}`}>{completedCount} of {checklist.length}</span>
          </div>
          <div className="neu-progress-track mb-3"><div className="neu-progress-fill" style={{ width: `${pct}%` }} /></div>
          <ol className="grid gap-1 md:grid-cols-3 xl:grid-cols-5">
            {checklist.map((item) => (
              <li key={item.label} className={item.done ? "phone-hide" : ""}>
                <Link to={item.to} className="list-row !py-2 text-sm font-semibold" style={{ color: item.done ? "var(--ink-3)" : "var(--ink)" }}>
                  {item.done ? <CheckCircle2 className="w-5 h-5 shrink-0" style={{ color: "var(--green)" }} /> : <Circle className="w-5 h-5 shrink-0" style={{ color: "var(--amber)" }} />}
                  <span className={item.done ? "line-through" : ""}>{item.label}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>

        <div className="m-strip grid grid-cols-2 md:grid-cols-4 gap-3">
          {quickStats.map((s) => {
            const Icon = s.icon;
            return (
              <Link key={s.label} to={s.to} className={`rounded-2xl p-3.5 tone-${s.tone}`} style={{ background: "var(--tone-soft)", border: "1px solid color-mix(in srgb, var(--tone) 28%, var(--surface))" }}>
                <Icon className="w-4 h-4" style={{ color: "var(--tone)" }} />
                <p className="mt-2 text-2xl font-extrabold leading-none" style={{ color: "var(--ink)" }}><CountUp value={s.value} /></p>
                <p className="mt-1 text-xs font-semibold" style={{ color: "var(--ink-2)" }}>{s.label}</p>
              </Link>
            );
          })}
        </div>
      </div>

      {/* every admin area, grouped */}
      <div className="grid gap-4 min-w-0 xl:grid-cols-3">
        {ADMIN_GROUPS.map((g) => {
          const items = ADMIN_SECTIONS.filter((s) => s.group === g.title);
          return (
            <section key={g.title} className="neu-card">
              <div className="card-head"><h2>{g.title}</h2><span className={`chip chip-${g.tone}`}>{items.length} areas</span></div>
              <div className="m-areas grid gap-1 max-md:grid-cols-2 md:grid-cols-2 xl:grid-cols-1">
                {items.map((section) => {
                  const Icon = section.icon;
                  return (
                    <Link key={section.to} to={section.to} className="list-row group items-start">
                      <span className={`tile tile-${section.tone}`}><Icon className="w-[1.1rem] h-[1.1rem]" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold" style={{ color: "var(--ink)" }}>{section.title}</span>
                        <span className="phone-hide mt-0.5 block text-xs leading-relaxed" style={{ color: "var(--ink-3)" }}>{section.description}</span>
                      </span>
                      <ChevronRight className="w-4 h-4 mt-1 shrink-0 opacity-40 group-hover:opacity-100" style={{ color: "var(--brand)" }} />
                    </Link>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
