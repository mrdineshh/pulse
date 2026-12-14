import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, ClipboardCheck, Bug, Inbox, LogOut, Menu, Settings2, Sparkles, X } from 'lucide-react';
import { roleLabel } from '@taskapp/shared-types';
import { useSessionStore } from '../lib/auth/session-store';
import { resolveActiveRoleName } from '../lib/auth/roles';
import { Avatar } from '../components/ui/Avatar';
import { Portal } from '../components/ui/Portal';
import { RoleSwitcher } from './RoleSwitcher';
import { LeaveButton } from '../features/tasks/LeaveButton';
import { ReviewQueueList, useReviewQueue } from '../components/ReviewQueueButton';
import { useRequestsInbox } from '../features/tasks/RequestsToAnswer';
import type { NavItem } from './navigation';

/** What is waiting for this person (requests to answer, tasks to review): shown as rows in the More sheet and as a dot on the More tab. */
export function useAttention() {
  const { count: requests } = useRequestsInbox();
  const review = useReviewQueue();
  return { requests, review, total: requests + review.length };
}

/** The phone's bottom bar: the main places, then "More". It sits above the home-bar area of the phone. */
export function MobileTabBar({ tabs, pathname, moreOpen, attention, onMore }: { tabs: NavItem[]; pathname: string; moreOpen: boolean; attention: number; onMore: () => void }) {
  return (
    <nav className="m-tabbar" aria-label="Main navigation">
      {tabs.map((item) => {
        const Icon = item.icon;
        const active = !moreOpen && item.isActive(pathname);
        return (
          <Link key={item.to} to={item.to} className={`m-tab ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
            <span className="m-tab-ico"><Icon className="h-[1.2rem] w-[1.2rem]" /></span>
            <span className="m-tab-label">{item.short ?? item.label}</span>
          </Link>
        );
      })}
      <button type="button" onClick={onMore} className={`m-tab ${moreOpen ? 'active' : ''}`} aria-haspopup="dialog" aria-expanded={moreOpen}>
        <span className="m-tab-ico">
          <Menu className="h-[1.2rem] w-[1.2rem]" />
          {attention > 0 && <i className="m-dot" aria-label={`${attention} waiting for you`} />}
        </span>
        <span className="m-tab-label">More</span>
      </button>
    </nav>
  );
}

interface MoreSheetProps {
  open: boolean;
  onClose: () => void;
  moreItems: NavItem[];
  pathname: string;
  attention: ReturnType<typeof useAttention>;
  canAnswerRequests: boolean;
  onGuide: () => void;
  onBug: () => void;
  onLogout: () => void;
}

/** The More sheet: your profile, "viewing as", what waits for you, the pages that are not on the bar, and account actions. */
export function MobileMoreSheet({ open, onClose, moreItems, pathname, attention, canAnswerRequests, onGuide, onBug, onLogout }: MoreSheetProps) {
  const currentUser = useSessionStore((s) => s.currentUser);
  const [reviewOpen, setReviewOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const roleName = resolveActiveRoleName(currentUser);
  const act = (fn: () => void) => () => { onClose(); fn(); };

  return (
    <Portal>
      <div className="sheet-backdrop sheet-open" role="dialog" aria-modal="true" aria-label="Menu" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="sheet-panel m-more">
          <div className="sheet-grab" aria-hidden />
          <div className="m-profile">
            <Avatar name={currentUser?.full_name} userId={currentUser?.id} size={44} className="!ring-0" />
            <div className="min-w-0 flex-1">
              <p className="m-profile-name">{currentUser?.full_name}</p>
              <p className="m-profile-role">{roleName ? roleLabel(roleName) : 'Member'}</p>
            </div>
            <button type="button" onClick={onClose} className="sheet-close" aria-label="Close"><X className="h-4 w-4" /></button>
          </div>

          <div className="m-body">
            <RoleSwitcher collapsed={false} />

            {attention.total > 0 && (
              <div className="m-group">
                <p className="m-group-title">Waiting for you</p>
                {canAnswerRequests && attention.requests > 0 && (
                  <Link to="/settings#requests" className="m-row">
                    <span className="m-row-ico coral"><Inbox className="h-4 w-4" /></span>
                    <span className="m-row-text">Requests to answer</span>
                    <span className="m-count">{attention.requests > 99 ? '99+' : attention.requests}</span>
                    <ChevronRight className="m-row-go" />
                  </Link>
                )}
                {attention.review.length > 0 && (
                  <>
                    <button type="button" className="m-row" onClick={() => setReviewOpen((v) => !v)} aria-expanded={reviewOpen}>
                      <span className="m-row-ico amber"><ClipboardCheck className="h-4 w-4" /></span>
                      <span className="m-row-text">Tasks to review</span>
                      <span className="m-count">{attention.review.length}</span>
                      <ChevronDown className="m-row-go" style={{ transform: reviewOpen ? 'rotate(180deg)' : undefined }} />
                    </button>
                    {reviewOpen && <div className="m-review"><ReviewQueueList items={attention.review} onPick={onClose} /></div>}
                  </>
                )}
              </div>
            )}

            {moreItems.length > 0 && (
              <div className="m-group">
                <p className="m-group-title">More places</p>
                <div className="m-tiles">
                  {moreItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link key={item.to} to={item.to} className={`m-tile ${item.isActive(pathname) ? 'active' : ''}`}>
                        <span className="m-tile-ico"><Icon className="h-5 w-5" /></span>
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="m-group">
              <p className="m-group-title">You</p>
              <Link to="/settings" className="m-row"><span className="m-row-ico"><Settings2 className="h-4 w-4" /></span><span className="m-row-text">Settings</span><ChevronRight className="m-row-go" /></Link>
              <button type="button" className="m-row" onClick={act(onGuide)}><span className="m-row-ico"><Sparkles className="h-4 w-4" /></span><span className="m-row-text">All features</span><ChevronRight className="m-row-go" /></button>
              <div className="m-leave"><LeaveButton /></div>
              <button type="button" className="m-row" onClick={act(onBug)}><span className="m-row-ico"><Bug className="h-4 w-4" /></span><span className="m-row-text">Report a bug</span><ChevronRight className="m-row-go" /></button>
              <button type="button" className="m-row danger" onClick={act(onLogout)}><span className="m-row-ico coral"><LogOut className="h-4 w-4" /></span><span className="m-row-text">Sign out</span></button>
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}
