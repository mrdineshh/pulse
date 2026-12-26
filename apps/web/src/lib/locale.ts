/**
 * Indian standards everywhere. The browser's own language decides how dates and numbers are written when a screen does not say, so one
 * person sees 11/04/2026 and another 04/11/2026. This makes every screen use India's way unless it asks for something else:
 *   - a full date is always day, short month, year: 4 Nov 2026 (whatever the screen asked for: "04-11-2026", "11/4/2026" …);
 *     a date with no year (4 Nov), a long month name (November 2026) or a weekday keeps its words;
 *   - times are 12-hour with am / pm: 4 Nov 2026, 02:30 pm;
 *   - big numbers are grouped the Indian way: 1,23,456.
 * It is loaded once, before the app starts (see main.tsx).
 */
export const INDIA = 'en-IN';

type Fn = (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) => string;

const isIndia = (locales?: Intl.LocalesArgument) => locales === undefined || (typeof locales === 'string' && locales.toLowerCase().startsWith('en-in'));
const shown = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const shownUtc = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** 4 Nov 2026, read in the zone the caller asked for (UTC for date-only values, otherwise the viewer's own). */
export function dayMonthYear(d: Date, utc = false): string {
  // format() throws on a date that is not one; an empty value must not take the screen down
  return Number.isNaN(d.getTime()) ? '' : (utc ? shownUtc : shown).format(d);
}

/** Does this ask for a complete date (day, month and year, no weekday and no month name)? */
function wantsFullDate(o?: Intl.DateTimeFormatOptions): boolean {
  if (!o) return true;
  const hasAny = o.day || o.month || o.year || o.weekday || o.hour || o.minute || o.dateStyle || o.timeStyle;
  if (!hasAny) return true;
  if (o.weekday || o.dateStyle || o.timeStyle) return false;
  if (!(o.day && o.month && o.year)) return false;
  return o.month !== 'long';
}

function withIndia(original: Fn, kind: 'date' | 'time' | 'both'): Fn {
  return function patched(this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    if (kind !== 'time' && isIndia(locales) && !Number.isNaN(this.getTime())) {
      const utc = options?.timeZone === 'UTC';
      const hasTime = !!(options?.hour || options?.minute);
      const hasDay = !!(options?.day || options?.month || options?.year || options?.weekday || options?.dateStyle);
      // toLocaleString() with nothing asked for means date and time; toLocaleDateString() with nothing asked for means the date only
      const wantsTime = hasTime || (kind === 'both' && !options?.timeStyle && !hasDay);
      const dateOptions = options ? ({ ...options, hour: undefined, minute: undefined, second: undefined } as Intl.DateTimeFormatOptions) : undefined;
      if (!options?.timeStyle && (hasDay || !hasTime) && wantsFullDate(hasDay ? dateOptions : undefined)) {
        const date = dayMonthYear(this, utc);
        if (!wantsTime) return date;
        const time = original.call(this, INDIA, { hour: '2-digit', minute: '2-digit', hour12: true, ...(options?.timeZone ? { timeZone: options.timeZone } : {}) });
        return `${date}, ${String(time).split(', ').pop()?.toLowerCase()}`;
      }
    }
    return original.call(this, locales ?? INDIA, options);
  };
}

export function useIndianFormats(): void {
  const d = Date.prototype;
  d.toLocaleDateString = withIndia(d.toLocaleDateString as Fn, 'date');
  d.toLocaleTimeString = withIndia(d.toLocaleTimeString as Fn, 'time');
  d.toLocaleString = withIndia(d.toLocaleString as Fn, 'both');
  const numberOriginal = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = function patchedNumber(this: number, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
    return numberOriginal.call(this, locales ?? INDIA, options);
  };
}
