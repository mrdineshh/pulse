import { useViewOnly } from "../../lib/permissions/useViewOnly";
import { MarksSummary, ScoreBreakdown } from "./ScoreBreakdown";
import { RecognitionCard } from "./RecognitionCard";
import { BadgeGuide, AppreciateDialog } from "./BadgesAndThanks";
import { MonthStepper } from "./MonthStepper";
import { usePersistedState } from "../../lib/utils/usePersisted";
import { useState, useEffect } from "react";
import { Navigate, useNavigate, useLocation, useParams } from "react-router-dom";
import { usePermission } from "../../lib/permissions/usePermission";
import { useUsers } from "../../features/tasks/hooks";
import { Trophy, ChevronLeft, Medal, Moon, Heart } from "lucide-react";
import { useDepartments, useLeaderboard, useMyScorecard, useUserScorecard } from "../../features/tasks/hooks";
import { useSessionStore } from "../../lib/auth/session-store";
import { DateRangePicker, resolvePreset, type DateRangeResult } from "../../components/DateRangePicker";
import { NeuSelect } from "../../components/NeuSelect";
import { Avatar } from "../../components/ui/Avatar";
import { useUserPaths, useUserRef } from "../../features/tasks/useRefs";
import { scorecardPath } from "../../lib/utils/refs";
import { istRangeIso, localYmd } from "../../lib/utils/dates";
import { PageHeader } from '../../components/ui/PageHeader';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { CountUp } from '../../components/ui/CountUp';
import { FirstName } from '../../components/ui/FirstName';
import { ScoreDesk } from './ScoreDesk';
import { useIsMobile } from '../../lib/useIsMobile';


function defaultDateRange(): DateRangeResult {
  const { start, end } = resolvePreset("this_month");
  return { preset: "this_month", start: localYmd(start), end: localYmd(end) };
}



/** A half-cleared (or saved) date range falls back to this month: an empty date used to crash the page on every visit. */
function usableRange(r: DateRangeResult): DateRangeResult {
  // the same text istRangeIso builds a date from
  const bad = (ymd: string) => Number.isNaN(new Date(`${ymd}T00:00:00+05:30`).getTime());
  if (!r.preset) return bad(r.start) || bad(r.end) ? defaultDateRange() : r;
  // a saved preset means "this month" as of today, not the dates it was saved with
  const { start, end } = resolvePreset(r.preset);
  return { preset: r.preset, start: localYmd(start), end: localYmd(end) };
}

export function ScorecardSection({ userId, userName, onBack, showBreakdown = false, range, onRangeChange, hideHeading = false }: { userId?: string; userName?: string; onBack?: () => void; showBreakdown?: boolean; range?: DateRangeResult; hideHeading?: boolean; onRangeChange?: (r: DateRangeResult) => void }) {
  const paths = useUserPaths();
  // the chosen month stays when the person leaves the page and comes back
  const [ownRange, setOwnRange] = usePersistedState<DateRangeResult>("scorecard.range", defaultDateRange());
  // on the Scorecard page one period control above both sides sets the period; on a person's page the section has its own
  const shared = !!range && !!onRangeChange;
  const dateRange = usableRange(range ?? ownRange);
  const setDateRange = onRangeChange ?? setOwnRange;
  const navigate = useNavigate();
  const currentUserId = useSessionStore((st) => st.currentUser?.id);

  const { start: startIso, end: endIso } = istRangeIso(dateRange.start, dateRange.end);
  const mine     = useMyScorecard(startIso, endIso);
  const forUser  = useUserScorecard(userId, startIso, endIso);
  const { data, isLoading } = userId ? forUser : mine;

  return (
    <section className="space-y-4">
      {!hideHeading && <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {onBack && (
            <button onClick={onBack} className="nav-icon-btn w-8 h-8 max-md:!hidden" aria-label="Back to my scorecard">
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
          <div className="max-md:sr-only">
            <h2 className="text-3xl font-extrabold leading-tight tracking-tight" style={{ color: 'var(--ink)' }}>{userName ? `${userName}'s scorecard` : 'My scorecard'}</h2>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{userId ? 'How the score is worked out, step by step' : 'Your own score.'}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 max-md:w-full max-md:flex-nowrap">
          {!shared && <MonthStepper value={dateRange} onChange={setDateRange} />}
          {!shared && <div className="w-56 max-md:w-auto max-md:min-w-0 max-md:flex-1"><DateRangePicker value={dateRange} onChange={setDateRange} /></div>}
        </div>
      </div>}

      {isLoading && <ContentLoader />}
      {!isLoading && !data && !hideHeading && (
        <p className="text-sm rounded-2xl px-4 py-3" style={{ color: 'var(--ink-3)', background: 'var(--surface-2)' }}>No score for this period. Only employees in a team with scoring rules are scored.</p>
      )}
      {data && showBreakdown && <ScoreBreakdown data={data} />}
      {data && !showBreakdown && <MarksSummary data={data} />}
      {data && (userId ?? currentUserId) && <RecognitionCard userId={(userId ?? currentUserId)!} data={data} viewingOther={!!userId && userId !== currentUserId} range={{ start: startIso, end: endIso }} />}
    </section>
  );
}

export function ScorecardPage() {
  return useIsMobile() ? <PhoneScorecard /> : <ScoreDesk />;
}

function PhoneScorecard() {
  const paths = useUserPaths();
  const currentUser = useSessionStore((s) => s.currentUser);
  const { data: departments } = useDepartments();
  const [departmentId, setDepartmentId]     = usePersistedState("scorecard.department", currentUser?.primary_department_id ?? "");
  const navigate = useNavigate();
  // one period for the whole page: it sets both my scorecard and the leaderboard
  const [savedRange, setLeaderboardRange] = usePersistedState<DateRangeResult>("scorecard.range", defaultDateRange());
  const leaderboardRange = usableRange(savedRange);

  useEffect(() => {
    if (!departmentId && departments && departments.length > 0) {
      const match = departments.find((d) => d.id === currentUser?.primary_department_id);
      setDepartmentId(match ? match.id : departments[0].id);
    }
  }, [departments, currentUser?.primary_department_id, departmentId]);

  const { start: startIso, end: endIso } = istRangeIso(leaderboardRange.start, leaderboardRange.end);
  const canViewOthers = usePermission('report.view');
  const { data: leaderboard, isLoading: leaderboardLoading } = useLeaderboard(departmentId || undefined, startIso, endIso);
  const [thanking, setThanking] = useState<string | null>(null);
  const viewOnly = useViewOnly();
  // only employees are scored: managers and above (and Viewers) get the leaderboard alone
  const mine = useMyScorecard(startIso, endIso);
  const unscored = viewOnly || (!mine.isLoading && !mine.data);

  const ranked = (leaderboard ?? []).filter((e) => (e.assessed_count ?? 0) > 0);
  // the podium groups people by medal, so a tie stands together on the same step and the next medals still show
  const byTier = (k: string) => ranked.filter((e) => e.reward_tier?.key === k);
  const steps = [
    { place: 2, key: 'silver', people: byTier('silver') },
    { place: 1, key: 'gold', people: byTier('gold') },
    { place: 3, key: 'bronze', people: byTier('bronze') },
  ].filter((st) => st.people.length > 0);
  const placeOf = (e: (typeof ranked)[number]) => (e.reward_tier?.key === 'gold' ? 1 : e.reward_tier?.key === 'silver' ? 2 : e.reward_tier?.key === 'bronze' ? 3 : new Set(ranked.filter((x) => (x.overall_score ?? 0) > (e.overall_score ?? 0)).map((x) => x.overall_score)).size + 1);
  const medalTone: Record<string, string> = { gold: 'amber', silver: 'sky', bronze: 'rose' };
  const fmtScore = (v: number | null | undefined) => (typeof v !== 'number' || !Number.isFinite(v) ? '0' : Number.isInteger(v) ? String(v) : v.toFixed(1));

  return (
    <div className="w-full space-y-5 animate-fade-in">
      <PageHeader
        icon={<Trophy className="w-5 h-5" />}
        title={unscored ? 'Scorecards' : 'My scorecard'}
        subtitle={unscored ? 'Employee scores by department. Open a name to see how the score was worked out.' : 'Your score out of 100 and your department.'}
        actions={<>
          <MonthStepper value={leaderboardRange} onChange={setLeaderboardRange} />
          <div className="w-56 max-md:w-auto max-md:min-w-0 max-md:flex-1"><DateRangePicker value={leaderboardRange} onChange={setLeaderboardRange} /></div>
        </>}
      />

      {/* own score beside the leaderboard; people who are not scored get the leaderboard across */}
      <div className={unscored ? '' : 'sc-top grid gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]'}>
      {!viewOnly && <ScorecardSection range={leaderboardRange} onRangeChange={setLeaderboardRange} hideHeading />}

      {/* the department, as a podium and a ranked list */}
      <section className="neu-card">
        <div className="card-head">
          <h2 className="flex items-center gap-2"><Trophy className="w-4 h-4" style={{ color: 'var(--amber)' }} /> Leaderboard</h2>
          {!viewOnly && <button type="button" onClick={() => setThanking('')} className="btn-neu !min-h-[2rem] !text-xs"><Heart className="h-3.5 w-3.5" /> Appreciate</button>}
        </div>
        <div className="mx-auto w-full max-w-sm">
          <NeuSelect value={departmentId} onChange={setDepartmentId} options={(departments ?? []).map((dept) => ({ value: dept.id, label: dept.name }))} compact style={{ width: '100%' }} />
        </div>

        {leaderboardLoading && <ContentLoader compact />}

        {/* the top three on a podium */}
        {steps.length > 0 && (
          <div className="mx-auto mt-5 grid max-w-xl items-end gap-3" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
            {steps.map((st) => {
              const tone = medalTone[st.key] ?? 'blue';
              const h = st.place === 1 ? '5.4rem' : st.place === 2 ? '4.4rem' : '3.6rem';
              return (
                <div key={st.key} className="flex flex-col items-center gap-1.5 min-w-0">
                  <div className="flex items-end justify-center -space-x-2">
                    {st.people.slice(0, 3).map((e) => (
                      <button key={e.user_id} type="button" title={e.full_name} onClick={() => navigate(paths.scorecardOf(e.user_id), { state: { name: e.full_name } })} disabled={e.user_id !== currentUser?.id && !canViewOthers} className="rounded-full disabled:cursor-default" style={{ boxShadow: '0 0 0 3px var(--surface)' }}>
                        <Avatar name={e.full_name} size={st.place === 1 ? 46 : 38} />
                      </button>
                    ))}
                  </div>
                  <span className="max-w-full break-words text-xs font-bold text-center" style={{ color: 'var(--ink)' }}>{st.people.map((e, i) => <span key={e.user_id}>{i > 0 ? ' & ' : ''}<FirstName name={e.full_name} /></span>)}</span>
                  <span className={`w-full rounded-t-2xl tone-${tone} flex flex-col items-center justify-start pt-2.5`} style={{ height: h, background: 'var(--tone-soft)' }}>
                    <span className="text-lg font-extrabold leading-none">{st.place}</span>
                    <span className="text-[11px] font-bold mt-1 opacity-80">{fmtScore(st.people[0].overall_score)}</span>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* everyone, ranked */}
        <ol className="mt-4 space-y-1.5">
          {leaderboard?.map((entry) => {
            const isMe = entry.user_id === currentUser?.id;
            const noData = (entry.assessed_count ?? 0) === 0;
            const tone = entry.reward_tier ? medalTone[entry.reward_tier.key] ?? 'blue' : '';
            return (
              <li key={entry.user_id} className="relative">
                <div
                  className="list-row w-full text-left !py-2.5 !px-3"
                  style={isMe ? { background: 'var(--brand-soft)', boxShadow: 'inset 0 0 0 1px var(--brand-line)' } : undefined}
                >
                  <span className={`tile !w-8 !h-8 text-xs font-extrabold ${tone ? `tile-${tone}` : ''}`} style={tone ? undefined : { background: 'var(--surface-3)', color: 'var(--ink-3)' }}>{noData ? '—' : placeOf(entry)}</span>
                  <Avatar name={entry.full_name} size={30} />
                  <span className="flex-1 min-w-0">
                    <span className="block break-words text-sm font-bold" style={{ color: 'var(--ink)' }}>
                      {isMe || canViewOthers ? (
                        <button type="button" className="text-left font-bold hover:underline" onClick={() => navigate(paths.scorecardOf(entry.user_id), { state: { name: entry.full_name } })}><FirstName name={entry.full_name} /></button>
                      ) : <FirstName name={entry.full_name} />}
                      {isMe && <span className="ml-1.5 text-[10px] font-extrabold uppercase" style={{ color: 'var(--brand)' }}>you</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-1 mt-0.5">
                      {entry.reward_tier && <span className={`chip chip-${tone} !text-[10px] !py-0`}>{entry.reward_tier.label}</span>}
                      {entry.deactivated && <span className="chip !text-[10px] !py-0" title="No longer active; the marks they earned stay">Deactivated</span>}
                      {entry.badges?.map((b) => (
                        <span key={b.key} title={b.detail} className={`chip !text-[10px] !py-0 ${b.key === 'overtime' ? 'chip-violet' : 'chip-green'}`}>{b.key === 'overtime' ? <Moon className="h-3 w-3" /> : <Medal className="h-3 w-3" />} {b.label}</span>
                      ))}
                      {(entry.appreciation ?? 0) > 0 && <span className="chip chip-rose !text-[10px] !py-0"><Heart className="h-3 w-3" /> {entry.appreciation}</span>}
                      {noData && <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Nothing recorded yet</span>}
                    </span>
                  </span>
                  <span className="text-base font-extrabold tabular-nums" style={{ color: 'var(--ink)' }}>{noData ? '—' : <CountUp value={fmtScore(entry.overall_score)} />}</span>
                </div>
              </li>
            );
          })}
          {leaderboard?.length === 0 && <li className="text-center text-sm py-4" style={{ color: 'var(--ink-3)' }}>Nobody in this department is scored in this period. Pick another department above.</li>}
        </ol>
        <div className="mt-3"><BadgeGuide /></div>
      </section>
      </div>
      {!viewOnly && mine.data && <ScoreBreakdown data={mine.data} summary={false} />}
      {thanking !== null && (
        <AppreciateDialog
          presetId={thanking || undefined}
          people={(leaderboard ?? []).filter((e) => e.user_id !== currentUser?.id && !e.deactivated).map((e) => ({ id: e.user_id, name: e.full_name }))}
          onClose={() => setThanking(null)}
        />
      )}
    </div>
  );
}

/** One person's full scorecard, opened from the leaderboard: every measure and how the number was worked out. */
export function ScorecardUserPage() {
  const { userId: ref } = useParams();
  const { id: userId, loading: resolving } = useUserRef(ref, scorecardPath);
  const canViewOthers = usePermission('report.view');
  const me = useSessionStore((st) => st.currentUser?.id);
  const navigate = useNavigate();
  const location = useLocation();
  const { data: people } = useUsers(undefined, true);
  const isMobile = useIsMobile();
  const name = (location.state as { name?: string } | null)?.name ?? (people as any[] | undefined)?.find((p) => p.id === userId)?.full_name ?? 'Scorecard';
  if (resolving) return <ContentLoader />;
  if (userId && userId !== me && !canViewOthers) return <Navigate to="/scorecard" replace />;
  if (!isMobile) return <ScoreDesk userId={userId} userName={name} />;
  return (
    <div className="space-y-6 animate-fade-in">
      <ScorecardSection userId={userId} userName={name} onBack={() => navigate('/scorecard')} showBreakdown />
    </div>
  );
}
