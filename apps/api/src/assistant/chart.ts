/**
 * Charts in an answer are one line of plain text, checked here before anything reaches the screen:
 *   [[chart: TYPE | TITLE | SERIES | Label=1,2; Label=3,4]]
 * TYPE is bar, column, line or pie; SERIES is a comma list of names (one name for a single series). A line that is not valid is dropped.
 */
export const CHART_TYPES = ['bar', 'column', 'line', 'area', 'stacked', 'pie', 'donut'] as const;

const clean = (v: string, max: number) => v.replace(/[|=;,\[\]<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function normaliseChart(inner: string): string | null {
  const parts = inner.split('|').map((p) => p.trim());
  if (parts.length !== 4) return null;
  const type = parts[0].toLowerCase();
  if (!(CHART_TYPES as readonly string[]).includes(type)) return null;
  const title = clean(parts[1], 80);
  const series = parts[2].split(',').map((x) => clean(x, 30)).filter(Boolean).slice(0, 4);
  if (!title || !series.length) return null;
  const rows: string[] = [];
  for (const entry of parts[3].split(';')) {
    const at = entry.lastIndexOf('=');
    if (at < 1) continue;
    const label = clean(entry.slice(0, at), 28);
    const nums = entry.slice(at + 1).split(',').map((n) => Number(n.trim()));
    if (!label || nums.length < 1 || nums.some((n) => !Number.isFinite(n))) continue;
    while (nums.length < series.length) nums.push(0);
    rows.push(`${label}=${nums.slice(0, series.length).map((n) => Math.round(n * 100) / 100).join(',')}`);
  }
  if (rows.length < 1 || rows.length > 30) return null;
  if ((type === 'pie' || type === 'donut') && series.length !== 1) return null;
  return `[[chart: ${type} | ${title} | ${series.join(',')} | ${rows.join('; ')}]]`;
}

/** Keeps valid chart lines, each on its own line, and removes the rest. */
export function tidyCharts(text: string): string {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/\[\[\s*chart\s*:/i.test(line)) { out.push(line); continue; }
    const re = /\[\[\s*chart\s*:([^\]]*)\]\]/gi;
    const before = line.replace(re, '').trim();
    if (before) out.push(before, '');
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const ok = normaliseChart(m[1]);
      if (ok) out.push(ok);
    }
  }
  return out.join(String.fromCharCode(10));
}
