/** "7 Dec" from a date or date-time string, without the time zone moving the day. */
export const shortDate = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
