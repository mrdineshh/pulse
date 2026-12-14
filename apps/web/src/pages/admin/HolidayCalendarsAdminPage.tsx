import { useMemo, useRef, useState } from 'react';
import { NeuSelect } from '../../components/NeuSelect';
import { CalendarDays, MapPin, RefreshCw, Upload } from 'lucide-react';
import {
  useAddHoliday,
  useBulkAddHolidays,
  useCreateHolidayCalendar,
  useDeleteHolidayCalendar,
  useHolidayCalendars,
  useRemoveHoliday,
  useSyncHolidays,
} from '../../features/admin/hooks';
import { CountryStateSelect } from '../../components/CountryStateSelect';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { SortTh, useTableSort, SortChips } from '../../components/SortableTable';
import { parseHolidayCsv } from '../../lib/csv';
import { formatRegion } from '../../lib/utils/region';
import { toast } from '../../lib/toast/toast-store';
import { ContentLoader } from '../../components/ui/ContentLoader';

const dayFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });

function SourceBadge({ source }: { source?: string }) {
  const auto = source === 'auto';
  return (
    <span
      className={`inline-flex rounded-full border-2 px-2 py-0.5 text-[10px] font-bold ${
        auto ? 'border-blue-500 text-blue-700 dark:text-blue-300' : 'border-violet-500 text-violet-700 dark:text-violet-300'
      }`}
    >
      {auto ? 'Auto-synced' : 'Added by admin'}
    </span>
  );
}

function CalendarCard({ cal }: { cal: any }) {
  const addHoliday = useAddHoliday();
  const bulkAdd = useBulkAddHolidays();
  const removeHoliday = useRemoveHoliday();
  const deleteCalendar = useDeleteHolidayCalendar();
  const syncHolidays = useSyncHolidays();
  const fileInput = useRef<HTMLInputElement>(null);
  const [leave, setLeave] = useState({ date: '', name: '' });

  const isOffice = cal.country === 'India' && cal.state === 'Karnataka';
  const years = useMemo(() => {
    const set = new Set<number>((cal.holidays ?? []).map((h: any) => Number(String(h.date).slice(0, 4))));
    set.add(new Date().getFullYear());
    return [...set].sort((a, b) => a - b);
  }, [cal.holidays]);
  const [year, setYear] = useState(new Date().getFullYear());
  const inYear = (cal.holidays ?? []).filter((h: any) => String(h.date).startsWith(String(year)));
  const { sorted, sort } = useTableSort<any>(inYear, {
    date: (h) => h.date,
    name: (h) => h.name,
    source: (h) => h.source,
  }, { key: 'date', dir: 'asc' });

  async function handleCsv(file: File) {
    const { rows, errors } = parseHolidayCsv(await file.text());
    if (errors.length > 0) toast.error(`${errors.length} row(s) skipped — ${errors[0]}${errors.length > 1 ? ` (+${errors.length - 1} more)` : ''}`);
    if (rows.length > 0) await bulkAdd.mutateAsync({ calendarId: cal.id, holidays: rows });
    else if (errors.length === 0) toast.error('No rows found in that file');
  }

  return (
    <div className="neu-card !p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-blue-600 bg-[var(--surface)] text-blue-600">
            <MapPin className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{formatRegion(cal.country, cal.state)}</h3>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {isOffice
                ? 'Synced holidays. They are skipped in dates and counts.'
                : 'Holidays for people working in this location.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isOffice && (
            <button type="button" disabled={syncHolidays.isPending} onClick={() => syncHolidays.mutate()} className="btn-neu !py-1.5 !px-3 !text-xs gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${syncHolidays.isPending ? 'animate-spin' : ''}`} /> Sync now
            </button>
          )}
          {!isOffice && (
            <button onClick={() => deleteCalendar.mutate(cal.id)} className="text-xs text-[color:var(--ink-3)] hover:text-red-600">Delete calendar</button>
          )}
        </div>
      </div>

      <NeuSelect className="w-32 md:hidden" value={String(year)} onChange={(v) => setYear(Number(v))} options={years.map((y) => ({ value: String(y), label: String(y) }))} />
      <div className="flex flex-wrap gap-1.5 max-md:hidden">
        {years.map((y) => (
          <button
            key={y}
            type="button"
            onClick={() => setYear(y)}
            className={`rounded-full border-2 px-3 py-0.5 text-xs font-semibold transition-colors ${
              y === year ? 'border-blue-600 bg-blue-600/10 text-blue-700 dark:text-blue-300' : 'border-transparent text-[color:var(--ink-3)] hover:bg-blue-600/5'
            }`}
          >
            {y}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto">
        <SortChips sort={sort} className="sticky left-0 px-4 py-2" />
        <table className="m-fold neu-table">
          <thead>
            <tr>
              <SortTh label="Date" sortKey="date" sort={sort} className="px-4" />
              <SortTh label="Holiday" sortKey="name" sort={sort} className="px-4" />
              <SortTh label="Source" sortKey="source" sort={sort} className="px-4" />
              <th className="px-4" />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr><td colSpan={4} className="px-4 text-center text-xs text-[color:var(--ink-3)]">No holidays in {year}.</td></tr>
            )}
            {sorted.map((h: any) => (
              <tr key={h.id} className="border-b border-[color:var(--line)] last:border-0">
                <td className="px-4 whitespace-nowrap tabular-nums text-[color:var(--ink-2)]">{dayFmt.format(new Date(h.date))}</td>
                <td className="px-4 font-medium text-[color:var(--ink)]">{h.name}</td>
                <td className="px-4"><SourceBadge source={h.source} /></td>
                <td className="px-4 text-right">
                  <button
                    onClick={() => removeHoliday.mutate({ calendarId: cal.id, holidayId: h.id })}
                    className="text-xs text-[color:var(--ink-3)] hover:text-red-600 dark:hover:text-red-400"
                    title={h.source === 'auto' ? 'Switch this holiday off (it will not come back on the next sync)' : 'Remove this leave'}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[color:var(--ink-3)]">Add an extra leave</p>
        <div className="flex flex-wrap items-center gap-2">
          <NeuDatePicker value={leave.date} onChange={(d) => setLeave((p) => ({ ...p, date: d }))} placeholder="Select date" compact style={{ minWidth: '140px' }} />
          <input
            value={leave.name}
            onChange={(e) => setLeave((p) => ({ ...p, name: e.target.value }))}
            placeholder="Reason (e.g. Company offsite)"
            className="neu-input text-xs flex-1 min-w-[160px]"
          />
          <button
            disabled={!leave.date || !leave.name.trim() || addHoliday.isPending}
            onClick={async () => {
              await addHoliday.mutateAsync({ calendarId: cal.id, data: { date: leave.date, name: leave.name.trim() } });
              setLeave({ date: '', name: '' });
            }}
            className="btn-primary !py-1.5 !px-3 !text-xs disabled:opacity-40"
          >
            Add leave
          </button>
          <button
            disabled={bulkAdd.isPending}
            onClick={() => fileInput.current?.click()}
            title="CSV with two columns: date (yyyy-mm-dd), name"
            className="btn-neu !py-1.5 !px-3 !text-xs gap-1 disabled:opacity-40"
          >
            <Upload className="h-3 w-3" /> {bulkAdd.isPending ? 'Uploading…' : 'Upload CSV'}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleCsv(file);
              e.target.value = '';
            }}
          />
        </div>
      </div>
    </div>
  );
}

/** Holiday calendars. The Bangalore, India calendar keeps itself in step with the Indian public
 * holiday calendar; admins only add extra leaves (company offsite, local closures, …). */
export function HolidayCalendarsAdminPage() {
  const { data: calendars, isLoading } = useHolidayCalendars();
  const createCalendar = useCreateHolidayCalendar();
  const [country, setCountry] = useState('');
  const [state, setState] = useState('');
  const [showOther, setShowOther] = useState(false);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!country.trim() || !state.trim()) return;
    await createCalendar.mutateAsync({ country, state });
    setCountry('');
    setState('');
  }

  const list = [...((calendars as any[]) ?? [])].sort(
    (a, b) => Number(b.country === 'India' && b.state === 'Karnataka') - Number(a.country === 'India' && a.state === 'Karnataka'),
  );

  return (
    <div className="space-y-4">
      {isLoading && <ContentLoader compact />}
      {list.map((cal) => <CalendarCard key={cal.id} cal={cal} />)}
      {!isLoading && list.length === 0 && (
        <div className="neu-card !p-4 flex items-center gap-2 text-sm text-[color:var(--ink-3)]">
          <CalendarDays className="h-4 w-4" /> The Bangalore calendar is being created — refresh in a moment.
        </div>
      )}

      <div>
        <button type="button" onClick={() => setShowOther((v) => !v)} className="text-xs font-semibold text-blue-600 hover:underline">
          {showOther ? 'Hide' : 'Add a calendar for another location'}
        </button>
        {showOther && (
          <form onSubmit={handleCreate} className="mt-2 flex gap-2 neu-card !p-4">
            <CountryStateSelect country={country} state={state} onCountryChange={setCountry} onStateChange={setState} />
            <button type="submit" disabled={createCalendar.isPending} className="btn-primary">Add calendar</button>
          </form>
        )}
      </div>
    </div>
  );
}
