import { Link, Outlet, Navigate, useLocation } from "react-router-dom";
import { LayoutGrid, ShieldCheck } from "lucide-react";
import { usePermission } from "../../lib/permissions/usePermission";
import { useSessionStore } from "../../lib/auth/session-store";
import { PageHeader } from "../../components/ui/PageHeader";
import { PageStage } from "../../components/ui/PageStage";
import { ADMIN_GROUPS, ADMIN_SECTIONS, sectionForPath } from "./adminSections";


/**
 * Admin area layout. The overview shows every area as a tile. Inside an area, a menu of all areas sits on the left (so you can move
 * between them in one click) and the area itself fills the right.
 */
export function AdminLayout() {
  const canAdmin = usePermission('department.manage');
  const bootstrapped = useSessionStore((s) => s.bootstrapped);
  const location = useLocation();

  if (!bootstrapped) return null;
  if (!canAdmin) return <Navigate to="/" replace />;

  const isOverview = location.pathname.replace(/\/+$/, '') === '/admin';
  const section = sectionForPath(location.pathname);
  const Icon = section?.icon;

  if (isOverview) {
    return (
      <PageStage pageKey={location.pathname}>
        <div className="space-y-5">
          <PageHeader title="Admin Console" subtitle="Manage your organisation settings, users, and workflows" icon={<ShieldCheck className="w-5 h-5" />} />
          <div className="min-w-0 admin-page"><Outlet /></div>
        </div>
      </PageStage>
    );
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[14.5rem_minmax(0,1fr)] items-start">
      {/* every admin area, one click away */}
      <nav className="neu-card side-stick !p-2 hidden xl:block" aria-label="Admin areas">
        <Link to="/admin" className="admin-nav-row !font-bold">
          <span className="tile tile-blue !w-7 !h-7 !rounded-lg"><LayoutGrid className="w-3.5 h-3.5" /></span> All areas
        </Link>
        <div className="my-1.5 mx-2 h-px" style={{ background: 'var(--line)' }} />
        {ADMIN_GROUPS.map((g) => (
          <div key={g.title} className="mb-1">
            <p className="px-3 pt-2 pb-1 text-[10px] font-extrabold uppercase tracking-[0.12em]" style={{ color: 'var(--ink-3)' }}>{g.title}</p>
            {ADMIN_SECTIONS.filter((s) => s.group === g.title).map((s) => {
              const SIcon = s.icon;
              const on = section?.to === s.to;
              return (
                <Link key={s.to} to={s.to} className={`admin-nav-row ${on ? 'is-on' : ''}`}>
                  <span className={`tile tile-${s.tone} !w-7 !h-7 !rounded-lg`}><SIcon className="w-3.5 h-3.5" /></span>
                  <span className="min-w-0 break-words">{s.title}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="min-w-0">
        <PageStage pageKey={`${location.pathname}|${new URLSearchParams(location.search).get('part') ?? ''}`}>
          <div key={location.pathname} className="space-y-5 min-w-0">
            <PageHeader
              title={section?.title ?? 'Admin'}
              subtitle={section?.description}
              icon={Icon ? <Icon className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
              actions={<Link to="/admin" className="btn-neu phone-hide xl:hidden"><LayoutGrid className="w-4 h-4" /> All areas</Link>}
            />
            <div className="min-w-0 admin-page"><Outlet /></div>
          </div>
        </PageStage>
      </div>
    </div>
  );
}
