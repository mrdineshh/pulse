import { Fragment } from "react";
import { Link, Outlet, Navigate, useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { usePermission } from "../../lib/permissions/usePermission";
import { useSessionStore } from "../../lib/auth/session-store";
import { BANNER_SLOT } from '../../components/ui/AdminKit';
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
        <div className="min-w-0 admin-page"><Outlet /></div>
      </PageStage>
    );
  }

  const group = section?.group.toLowerCase() ?? 'people';
  return (
    <div className={`stack g-${group}`}>
      <PageHeader
        title={section?.title ?? 'Admin'}
        subtitle={section?.description}
        icon={Icon ? <Icon className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
        actions={<span id={BANNER_SLOT} className="row" />}
      />
      <div className="adminwrap">
        {/* every admin area, one click away */}
        <nav className="side" aria-label="Admin areas">
          {ADMIN_GROUPS.map((g) => (
            <Fragment key={g.title}>
              <p>{g.title}</p>
              {ADMIN_SECTIONS.filter((s) => s.group === g.title).map(({ to, icon: SIcon, title }) => (
                <Link key={to} to={to} className={`g-${g.title.toLowerCase()}`} aria-current={section?.to === to ? 'page' : 'false'}><SIcon className="i" /><span>{title}</span></Link>
              ))}
            </Fragment>
          ))}
        </nav>
        <div className="min-w-0">
          <PageStage pageKey={`${location.pathname}|${new URLSearchParams(location.search).get('part') ?? ''}`}>
            <div key={location.pathname} className="space-y-5 min-w-0 admin-page"><Outlet /></div>
          </PageStage>
        </div>
      </div>
    </div>
  );
}
