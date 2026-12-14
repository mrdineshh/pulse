import { useViewOnly } from '../lib/permissions/useViewOnly';
import { OVERLAY_ROOT_ID } from '../components/ui/Portal';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { roleLabel } from '@taskapp/shared-types';
import { toast } from '../lib/toast/toast-store';
import { Bug, ChevronLeft, ChevronRight, LogOut, Settings2, Sparkles, Sun, Moon, Search } from 'lucide-react';
import { useTheme, DARK_THEME_ENABLED } from '../lib/theme/useTheme';
import { LeaveButton } from '../features/tasks/LeaveButton';
import { useSessionStore } from '../lib/auth/session-store';
import { useHasAnyPermission, usePermission } from '../lib/permissions/usePermission';
import { resolveActiveRoleName } from '../lib/auth/roles';
import { useBarMotion } from '../lib/motion/useMotion';
import { PageStage } from '../components/ui/PageStage';
import { RoleSwitcher } from './RoleSwitcher';
import { Breadcrumbs } from './Breadcrumbs';
import { ToastContainer } from '../components/ToastContainer';
import { NotificationBell } from '../components/NotificationBell';
import { NotificationDetailHost } from '../components/NotificationDetail';
import { NotificationPermissionBanner } from '../components/NotificationPermissionBanner';
import { ReviewQueueButton } from '../components/ReviewQueueButton';
import { GlobalSearch } from '../components/GlobalSearch';
import { BugReportModal } from '../components/BugReportModal';
import { BackButton } from '../components/BackButton';
import { ConfirmHost } from '../components/ConfirmHost';
import { OneTaskAtATimeDialog } from '../components/OneTaskAtATimeDialog';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { RouteFallback } from '../components/ui/RouteLoading';
import { ContentLoader } from '../components/ui/ContentLoader';
import { NewVersionBanner } from '../components/NewVersionBanner';
import { RequestsBadge } from '../features/tasks/RequestsToAnswer';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { hideBootSplash } from '../lib/bootSplash';
import { startActivityTracking, trackPage } from '../lib/activityTracker';
import { PulseLogo } from '../components/PulseLogo';
import { Avatar } from '../components/ui/Avatar';
import { useOrgHolidays } from '../lib/holidays/useOrgHolidays';
import { FeatureGuideHost, openFeatureGuide } from '../components/FeatureGuideHost';
import { AssistantChat, openAssistant } from '../components/AssistantChat';
import { useIsMobile } from '../lib/useIsMobile';
import { usePhoneTables } from '../lib/usePhoneTables';
import { useCanAnswerRequests } from '../lib/permissions/useCanAnswerRequests';
import { splitForPhone, visibleNav, type NavGroup } from './navigation';
import { MobileMoreSheet, MobileTabBar, useAttention } from './MobileNav';

/** Roles whose active view includes the Timesheet page */
const TIMESHEET_ROLES = new Set(['Manager', 'Head', 'Management', 'Viewer', 'Admin']);

const SIDEBAR_COLLAPSED_KEY = 'taskapp.sidebarCollapsed';

const NAV_GROUPS: NavGroup[] = ['Workspace', 'Insights', 'Organisation'];

/** Which page is on screen: its address, and the part of it that is shown as a page of its own (list, board, calls and the like). */
function stageKey(pathname: string, search: string): string {
  if (pathname.startsWith('/admin')) return '/admin';
  const params = new URLSearchParams(search);
  return `${pathname}|${params.get('view') ?? ''}|${params.get('tab') ?? ''}`;
}

export function Shell() {
  // Loads the holiday calendar into the shared working-day maths; pages re-mount once when it arrives.
  const { isLoading: holidaysLoading } = useOrgHolidays();
  const currentUser = useSessionStore((s) => s.currentUser);
  const clear = useSessionStore((s) => s.clear);
  const isAdmin = useHasAnyPermission('.manage');
  const canViewReports = usePermission('report.view');
  const isMobile = useIsMobile();
  usePhoneTables(isMobile);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1' || (typeof window !== 'undefined' && window.innerWidth < 1024));
  const [bugReportOpen, setBugReportOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const location = useLocation();
  const { theme, setTheme } = useTheme();
  // every page opens at the top (the page area is its own scroll box, so the browser does not do this by itself)
  const mainRef = useRef<HTMLElement | null>(null);
  useBarMotion(mainRef);
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0 });
  }, [location.pathname]);
  // on a phone the sheet and the search row close when a page is opened
  useEffect(() => { setMoreOpen(false); setSearchOpen(false); }, [location.pathname]);
  // turning the phone sideways (or opening on a tablet) must not leave a phone-only sheet behind
  useEffect(() => { if (!isMobile) { setMoreOpen(false); setSearchOpen(false); } }, [isMobile]);

  const activeRoleName = resolveActiveRoleName(currentUser);
  const timesheetGrant = !!currentUser?.access_grants?.timesheet;
  const showTimesheet = (!!activeRoleName && TIMESHEET_ROLES.has(activeRoleName)) || timesheetGrant;
  const showAdmin = isAdmin && activeRoleName === 'Admin';
  const viewOnly = useViewOnly();
  const canAnswerRequests = useCanAnswerRequests();
  const attention = useAttention();

  // The places in the menu: one list (navigation.ts) feeds the sidebar here and the phone's bottom bar and More sheet.
  const navItems = visibleNav({ viewOnly, showTimesheet, canViewReports, showAdmin });
  const phoneNav = splitForPhone(navItems);

  // A page the role you are viewing as cannot open (the menu hides it): leave it at once, with a short explanation. It runs when the role
  // changes as well as when a page is opened, so switching "Viewing as" while on such a page never leaves it on screen.
  const bootstrapped = useSessionStore((st) => st.bootstrapped);
  const goTo = useNavigate();
  useEffect(() => {
    if (!bootstrapped || !currentUser) return;
    const p = location.pathname;
    const denied = (p.startsWith('/tasks/timesheet') && !showTimesheet) || (p.startsWith('/reports') && !canViewReports) || (p.startsWith('/admin') && !showAdmin);
    if (denied) {
      toast.info(`That page is not available when you are viewing as ${roleLabel(activeRoleName)}`);
      goTo('/', { replace: true });
    }
  }, [bootstrapped, currentUser, location.pathname, showTimesheet, canViewReports, showAdmin, activeRoleName, goTo]);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      return next;
    });
  }

  async function handleLogout() {
    // Alerts for this person must not keep arriving on a phone they have signed out of.
    await import('../lib/native/nativeApp').then((m) => m.unregisterFromPush()).catch(() => {});
    await import('../lib/api-client/client').then(m => m.apiClient.auth.logout()).catch(() => {});
    clear();
    window.location.href = '/login';
  }


  const navLink = (to: string, label: string, Icon: typeof Search, active: boolean) => (
    <Link key={to} to={to} title={collapsed ? label : undefined} className={`nav-item ${active ? 'active' : ''} ${collapsed ? 'justify-center !px-0' : ''}`}>
      <span className="nav-ico"><Icon className="w-[1.05rem] h-[1.05rem]" /></span>
      {!collapsed && <span className="min-w-0 break-words">{label}</span>}
    </Link>
  );
  const section = (label: string) => (collapsed ? <div className="my-2 mx-3 h-px" style={{ background: 'var(--line)' }} /> : <div className="nav-section">{label}</div>);

  // the still logo from index.html goes away once the calendar is in and the page can draw for real
  useEffect(() => { if (!holidaysLoading) hideBootSplash(); }, [holidaysLoading]);
  // what people click and the pages they open are recorded, with the exact time, for the admin's activity history
  useEffect(() => { startActivityTracking(); }, []);
  useEffect(() => { trackPage(location.pathname + location.search); }, [location.pathname, location.search]);

  const page = (
    <main ref={mainRef} className="flex-1 overflow-y-auto px-2 pb-6">
      <div className="max-w-screen-2xl mx-auto"><NotificationPermissionBanner /></div>
      {holidaysLoading ? (
        <ContentLoader />
      ) : (
        <PageStage pageKey={stageKey(location.pathname, location.search)}>
          <div key={location.pathname.startsWith('/admin') ? '/admin' : location.pathname} className="relative w-full">
            <ErrorBoundary resetKey={location.pathname}>
              <Suspense fallback={<RouteFallback />}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </div>
        </PageStage>
      )}
      {/* where every pop-up and drawer is drawn, so it always covers the whole app (see components/ui/Portal.tsx) */}
      <section id={OVERLAY_ROOT_ID} />
    </main>
  );

  const overlays = (
    <>
      <ConfirmHost />
      <FeatureGuideHost />
      <AssistantChat />
      <NewVersionBanner />
      <ConnectionBanner />
      <OneTaskAtATimeDialog />
      <ToastContainer />
      <NotificationDetailHost />
      {bugReportOpen && <BugReportModal onClose={() => setBugReportOpen(false)} />}
    </>
  );

  // ─── Phone: a slim top bar, the page, and a bottom bar. Everything else is under More. ───
  if (isMobile) {
    const atHome = location.pathname === '/';
    // a main place gets a large title and no back arrow; an open task gets the whole screen (its own actions sit where the bottom bar was)
    const atTab = atHome || phoneNav.tabs.some((t) => t.to === location.pathname);
    const inTask = /^\/tasks\/(?!timeline|timesheet|board)[^/]+/.test(location.pathname);
    return (
      <div className={`app-shell app-shell-phone flex flex-col ${atTab ? '' : 'm-sub'}`} style={{ height: '100dvh' }}>
        <header className={`m-topbar ${atTab ? 'm-root' : ''}`}>
          {atHome ? (
            <Link to="/" className="m-logo" aria-label="Pulse home"><PulseLogo size={30} tilt /></Link>
          ) : atTab ? null : (
            <BackButton />
          )}
          <div className="m-title min-w-0 flex-1"><Breadcrumbs /></div>
          <button type="button" className="nav-icon-btn" onClick={() => setSearchOpen((v) => !v)} aria-label="Search tasks" aria-expanded={searchOpen}><Search className="w-4 h-4" /></button>
          <button type="button" className="nav-icon-btn" onClick={openAssistant} aria-label="Open the Pulse assistant"><Sparkles className="w-4 h-4" /></button>
          <NotificationBell />
        </header>
        {searchOpen && <div className="m-searchrow"><GlobalSearch autoFocus onDone={() => setSearchOpen(false)} /></div>}

        <div className="app-panel flex-1 min-w-0 min-h-0 flex flex-col overflow-clip">{page}</div>

        {!inTask && <MobileTabBar tabs={phoneNav.tabs} pathname={location.pathname} moreOpen={moreOpen} attention={attention.total} onMore={() => setMoreOpen(true)} />}
        <MobileMoreSheet
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          moreItems={phoneNav.more}
          pathname={location.pathname}
          attention={attention}
          canAnswerRequests={canAnswerRequests}
          onGuide={() => openFeatureGuide()}
          onBug={() => setBugReportOpen(true)}
          onLogout={handleLogout}
        />
        {overlays}
      </div>
    );
  }

  return (
    <div className="app-shell flex gap-3 p-3 overflow-clip" style={{ height: '100dvh' }}>
      {/* Sidebar: a floating card with grouped sections, the person at the bottom */}
      <aside className={`side-card flex flex-col shrink-0 transition-[width] duration-200 py-4 ${collapsed ? 'w-[4.6rem] px-2' : 'w-[15.75rem] px-3'}`} style={{ zIndex: 40 }}>
        <div className={`flex items-center ${collapsed ? 'justify-center' : 'justify-start'} mb-3 px-1.5`}>
          <Link to="/" className="flex items-center gap-2.5 min-w-0">
            <PulseLogo size={34} tilt />
            {!collapsed && <span className="text-lg font-extrabold tracking-tight" style={{ color: 'var(--ink)' }}>Pulse</span>}
          </Link>
        </div>
        {/* The one collapse / expand arrow: on the sidebar's edge at the top, in the same place open or closed, only the arrow turns */}
        <button
          onClick={toggleCollapsed}
          className="side-edge-btn"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
        </button>

        <RoleSwitcher collapsed={collapsed} />

        <nav className="flex-1 overflow-y-auto no-scrollbar space-y-0.5" aria-label="Main navigation">
          {NAV_GROUPS.map((group) => {
            const items = navItems.filter((i) => i.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group} className="space-y-0.5">
                {section(group)}
                {items.map((item) => navLink(item.to, item.label, item.icon, item.isActive(location.pathname)))}
              </div>
            );
          })}
        </nav>

        <div className="shrink-0 pt-3 space-y-1">
          <button onClick={() => setBugReportOpen(true)} title={collapsed ? 'Report a bug' : undefined} className={`nav-item w-full text-left ${collapsed ? 'justify-center !px-0' : ''}`}>
            <span className="nav-ico"><Bug className="w-4 h-4" /></span>
            {!collapsed && <span className="min-w-0 break-words">Report a bug</span>}
          </button>
        </div>
      </aside>

      {/* The page: a slim top bar on the background, then the content */}
      <div className="app-panel flex-1 min-w-0 flex flex-col overflow-clip">
        <header className="shrink-0 flex flex-wrap items-center gap-3 px-2 pt-1 pb-3">
          <BackButton />
          <div className="flex-1 min-w-0"><Breadcrumbs /></div>
          <div className="flex items-center gap-2 shrink-0">
            <GlobalSearch />
            <LeaveButton compact />
            {!viewOnly && <ReviewQueueButton />}
            <NotificationBell />
            <RequestsBadge />
            {DARK_THEME_ENABLED && (
              <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className="nav-icon-btn" title={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'} aria-label="Switch theme">
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            )}
            <div className="relative">
              <button onClick={() => setAvatarMenuOpen((v) => !v)} className="rounded-full p-0.5" style={{ border: '2px solid var(--brand)' }} title={currentUser?.full_name ?? 'Profile'} aria-label="Open profile menu">
                <Avatar name={currentUser?.full_name} userId={currentUser?.id} size={30} className="!ring-0" />
              </button>
              {avatarMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setAvatarMenuOpen(false)} />
                  <div className="absolute right-0 top-full mt-2 z-50 w-64 rounded-2xl overflow-hidden animate-pop-in" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-2)' }}>
                    <div className="flex items-center gap-3 px-4 py-3.5" style={{ background: 'var(--hero)', color: '#fff' }}>
                      <Avatar name={currentUser?.full_name} userId={currentUser?.id} size={38} className="!ring-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold leading-tight min-w-0 break-words">{currentUser?.full_name}</p>
                        <p className="text-[11px] font-semibold opacity-90 min-w-0 break-words">{activeRoleName ?? 'Member'}</p>
                      </div>
                    </div>
                    <div className="p-1.5 space-y-0.5">
                      <button type="button" onClick={() => { setAvatarMenuOpen(false); openFeatureGuide(); }} className="flex w-full items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-[var(--surface-2)]" style={{ color: 'var(--ink-2)' }}>
                        <Sparkles className="w-4 h-4" /> All features
                      </button>
                      <Link to="/settings" onClick={() => setAvatarMenuOpen(false)} className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-[var(--surface-2)]" style={{ color: 'var(--ink-2)' }}>
                        <Settings2 className="w-4 h-4" /> Settings
                      </Link>
                      <button onClick={() => { setAvatarMenuOpen(false); handleLogout(); }} className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-semibold text-left hover:bg-[var(--coral-soft)]" style={{ color: 'var(--coral)' }}>
                        <LogOut className="w-4 h-4" /> Sign out
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {page}
      </div>

      {overlays}
    </div>
  );
}
