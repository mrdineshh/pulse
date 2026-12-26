import { FinishTimeHost } from '../components/FinishTimeHost';
import { useViewOnly } from '../lib/permissions/useViewOnly';
import { OVERLAY_ROOT_ID } from '../components/ui/Portal';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { roleLabel } from '@taskapp/shared-types';
import { toast } from '../lib/toast/toast-store';
import { Bug, Sparkles, Search } from 'lucide-react';
import { signOut } from '../lib/auth/signOut';
import { LeaveButton } from '../features/tasks/LeaveButton';
import { useSessionStore } from '../lib/auth/session-store';
import { useHasAnyPermission, usePermission } from '../lib/permissions/usePermission';
import { resolveActiveRoleName } from '../lib/auth/roles';
import { useBarMotion } from '../lib/motion/useMotion';
import { PageStage } from '../components/ui/PageStage';
import { LeavingPage } from '../components/ui/LeavingPage';
import { Breadcrumbs } from './Breadcrumbs';
import { ToastContainer } from '../components/ToastContainer';
import { NotificationBell } from '../components/NotificationBell';
import { NotificationDetailHost } from '../components/NotificationDetail';
import { NotificationPermissionBanner } from '../components/NotificationPermissionBanner';
import { ReviewQueueButton } from '../components/ReviewQueueButton';
import { GlobalSearch } from '../components/GlobalSearch';
import { Finder } from '../components/Finder';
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
import { splitForPhone, visibleNav } from './navigation';
import { MobileMoreSheet, MobileTabBar, useAttention } from './MobileNav';

/** Roles whose active view includes the Timesheet page */
const TIMESHEET_ROLES = new Set(['Manager', 'Head', 'Management', 'Viewer', 'Admin']);

/** Which page is on screen: its address, and the part of it that is shown as a page of its own (list, board, calls and the like). */
function stageKey(pathname: string, search: string): string {
  if (pathname.startsWith('/admin')) return '/admin';
  const params = new URLSearchParams(search);
  return `${pathname}|${params.get('view') ?? ''}|${params.get('tab') ?? ''}`;
}

/** Which drawing the page's banner carries (styles/design.css). */
function pageName(pathname: string, search: string): string {
  if (pathname === '/tasks/timeline') return 'timeline';
  if (pathname.startsWith('/tasks/timesheet')) return 'timesheet';
  if (pathname === '/tasks' && new URLSearchParams(search).get('view') === 'calls') return 'calls';
  return pathname.split('/')[1] || 'home';
}

export function Shell() {
  // Loads the holiday calendar into the shared working-day maths; pages re-mount once when it arrives.
  const { isLoading: holidaysLoading } = useOrgHolidays();
  const currentUser = useSessionStore((s) => s.currentUser);
  const isAdmin = useHasAnyPermission('.manage');
  const canViewReports = usePermission('report.view');
  const isMobile = useIsMobile();
  usePhoneTables(isMobile);
  const [bugReportOpen, setBugReportOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const location = useLocation();
  // every page opens at the top (the page area is its own scroll box, so the browser does not do this by itself)
  const mainRef = useRef<HTMLElement | null>(null);
  useBarMotion(mainRef);
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0 });
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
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

  // the still logo from index.html goes away once the calendar is in and the page can draw for real
  useEffect(() => { if (!holidaysLoading) hideBootSplash(); }, [holidaysLoading]);
  // what people click and the pages they open are recorded, with the exact time, for the admin's activity history
  useEffect(() => { startActivityTracking(); }, []);
  useEffect(() => { trackPage(location.pathname + location.search); }, [location.pathname, location.search]);

  const page = (
    <main id="main" ref={mainRef} data-page={pageName(location.pathname, location.search)} className={isMobile ? 'flex-1 overflow-y-auto px-2 pb-6' : ''}>
      <NotificationPermissionBanner />
      {holidaysLoading ? (
        <ContentLoader />
      ) : (
        <PageStage pageKey={stageKey(location.pathname, location.search)}>
          <div key={location.pathname.startsWith('/admin') ? '/admin' : location.pathname} className="relative w-full">
            <ErrorBoundary resetKey={location.pathname}>
              <LeavingPage />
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
      <FinishTimeHost />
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
          onLogout={() => void signOut()}
        />
        {overlays}
      </div>
    );
  }

  // ─── Desktop: the mock-up's bar across the top; the page under it scrolls with the window. ───
  return (
    <div id="app">
      <header className="bar">
        <nav className="rail" id="rail" aria-label="Main">
          <Link className="logo" to="/" aria-label="Pulse home"><span><svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12h4l2-6 4 12 2-6h6" /></svg></span><em>Pulse</em></Link>
          <NavMenu items={navItems} pathname={location.pathname} />
        </nav>
        <div className="top" id="top">
          <BackButton className="btn small back" />
          <span className="grow" />
          <Finder showTimesheet={showTimesheet} canViewReports={canViewReports} />
          {!viewOnly && <ReviewQueueButton />}
          <RequestsBadge />
          <LeaveButton compact />
          <button type="button" className="icon-btn" onClick={() => setBugReportOpen(true)} title="Report a bug" aria-label="Report a bug"><Bug className="i" /></button>
          <NotificationBell />
          <Link to="/settings" className="who" title="Your profile" aria-current={location.pathname.startsWith('/settings') ? 'page' : undefined}>
            <Avatar name={currentUser?.full_name} userId={currentUser?.id} size={30} className="!ring-0 av" />
            <span className="who-name">{currentUser?.full_name}</span>
          </Link>
        </div>
      </header>

      {page}

      <button type="button" className="fab" onClick={openAssistant} aria-label="Ask Pulse" title="Ask Pulse"><Sparkles className="i" /><span>Ask Pulse</span></button>
      {overlays}
    </div>
  );
}

/** The menu: the white marker slides to the page you are on. */
function NavMenu({ items, pathname }: { items: ReturnType<typeof visibleNav>; pathname: string }) {
  const menu = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    const place = () => {
      const on = menu.current?.querySelector<HTMLElement>('.nav[aria-current=page]');
      const pill = mark.current;
      if (!pill) return;
      pill.style.opacity = on?.offsetWidth ? '1' : '0';
      if (!on) return;
      // the first time it is simply there; it only slides between pages
      const first = !pill.style.width;
      if (first) pill.style.transition = 'none';
      Object.assign(pill.style, { width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px`, transform: `translate(${on.offsetLeft}px, ${on.offsetTop}px)` });
      if (first) { void pill.offsetWidth; pill.style.transition = ''; }
    };
    place();
    void document.fonts?.ready.then(place);
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [pathname, items.length]);
  return (
    <div ref={menu} className="menu">
      <i ref={mark} className="glide" aria-hidden="true" />
      {items.map((item) => (
        <Link key={item.to} className="nav" to={item.to} aria-current={item.isActive(pathname) ? 'page' : undefined}>
          <item.icon className="i" aria-hidden="true" /><span>{item.label}</span>
        </Link>
      ))}
    </div>
  );
}
