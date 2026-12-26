import { useMemo, useRef, useState } from 'react';
import { Check, Plus, Upload, X } from 'lucide-react';
import { Empty, Tbl } from '../../components/ui/AdminKit';
import { appConfirm } from '../../components/ConfirmHost';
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
import { useTableSort } from '../../components/SortableTable';
import { parseHolidayCsv } from '../../lib/csv';
import { formatRegion } from '../../lib/utils/region';
import { toast } from '../../lib/toast/toast-store';
import { ContentLoader } from '../../components/ui/ContentLoader';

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
    <>
      <div className="seg" role="group" aria-label="Year">
        {years.map((y) => <button key={y} type="button" aria-pressed={y === year} onClick={() => setYear(y)}>{y}</button>)}
      </div>
      <section className="card">
        <header>
          <h2 className="row">{formatRegion(cal.country, cal.state)} · {year}</h2>
          <span className="row">
            {isOffice && <button type="button" className="btn small" disabled={syncHolidays.isPending} onClick={() => syncHolidays.mutate()}><Check className="i w-4 h-4" />Sync now</button>}
            {!isOffice && <button type="button" className="btn small danger" onClick={async () => { if (await appConfirm({ title: 'Delete this calendar?', message: `The ${formatRegion(cal.country, cal.state)} calendar and its holidays are removed.`, confirmLabel: 'Delete', variant: 'danger' })) deleteCalendar.mutate(cal.id); }}>Delete calendar</button>}
          </span>
        </header>
        <p className="small muted">{isOffice ? 'Synced holidays. They are skipped in dates and counts.' : 'Holidays for people working in this location.'}</p>
        <Tbl<any>
          rows={sorted}
          rowKey={(h) => h.id}
          sort={sort}
          none={`No holidays in ${year}.`}
          cols={[
            { label: 'Date', k: 'date', cell: (h) => new Date(h.date).toLocaleDateString('en-IN', { timeZone: 'UTC' }) },
            { label: 'Holiday', k: 'name', cell: (h) => h.name },
            { label: 'Source', k: 'source', cell: (h) => <span className="chip">{h.source === 'auto' ? 'Public holiday' : 'Added by you'}</span> },
            { label: '', cell: (h) => (
              <button type="button" className="btn small danger" title={h.source === 'auto' ? 'Switch this holiday off (it will not come back on the next sync)' : 'Remove this leave'} onClick={async () => { if (await appConfirm({ title: `Remove ${h.name}?`, message: 'It is counted as a working day again.', confirmLabel: 'Remove', variant: 'danger' })) removeHoliday.mutate({ calendarId: cal.id, holidayId: h.id }); }}><X className="i w-4 h-4" />Remove</button>
            ) },
          ]}
        />
      </section>

      <section className="card">
        <header>
          <h2 className="row">Add an extra leave</h2>
          <span className="row">
            <button type="button" className="btn small" disabled={bulkAdd.isPending} onClick={() => fileInput.current?.click()} title="CSV with two columns: date (yyyy-mm-dd), name"><Upload className="i w-4 h-4" />{bulkAdd.isPending ? 'Uploading…' : 'Upload CSV'}</button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) handleCsv(file); e.target.value = ''; }} />
          </span>
        </header>
        <form className="formgrid" onSubmit={async (e) => { e.preventDefault(); if (!leave.date || !leave.name.trim()) return; await addHoliday.mutateAsync({ calendarId: cal.id, data: { date: leave.date, name: leave.name.trim() } }); setLeave({ date: '', name: '' }); }}>
          <label className="stack" style={{ gap: 6 }}><b className="small">Date</b><input type="date" className="field" value={leave.date} onChange={(e) => setLeave((p) => ({ ...p, date: e.target.value }))} /></label>
          <label className="stack" style={{ gap: 6 }}><b className="small">Reason</b><input className="field" value={leave.name} onChange={(e) => setLeave((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. Company offsite" /></label>
          <button type="submit" className="btn" disabled={!leave.date || !leave.name.trim() || addHoliday.isPending}><Plus className="i w-4 h-4" />Add leave</button>
        </form>
      </section>
    </>
  );
}

/** Holiday calendars. The Bangalore, India calendar keeps itself in step with the Indian public
 * holiday calendar; admins only add extra leaves (company offsite, local closures, …). */
export function HolidayCalendarsAdminPage() {
  const { data: calendars, isLoading } = useHolidayCalendars();
  const createCalendar = useCreateHolidayCalendar();
  const [country, setCountry] = useState('');
  const [state, setState] = useState('');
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
    <div className="stack">
      {isLoading && <ContentLoader compact />}
      {list.map((cal) => <CalendarCard key={cal.id} cal={cal} />)}
      {!isLoading && list.length === 0 && <Empty title="No calendar yet">The Bangalore calendar is being created. Refresh in a moment.</Empty>}

      <section className="card">
        <header><h2 className="row">Add a calendar</h2></header>
        <form onSubmit={handleCreate} className="row">
          <CountryStateSelect country={country} state={state} onCountryChange={setCountry} onStateChange={setState} />
          <button type="submit" className="btn" disabled={createCalendar.isPending || !country.trim() || !state.trim()}><Plus className="i w-4 h-4" />Add calendar</button>
        </form>
      </section>
    </div>
  );
}
