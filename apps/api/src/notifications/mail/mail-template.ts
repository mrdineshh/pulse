/**
 * The look of every email Pulse sends, matching the light Pulse theme: a soft blue-white page, one white rounded card, the Pulse mark,
 * pastel number tiles, quiet bar and meter charts, simple task rows and one solid blue button. Email apps ignore most CSS and run no
 * scripts, so everything is table-based with inline styles, and every chart is drawn with table cells (it shows the same in Gmail,
 * Outlook and phone apps, with no images to download).
 */

export type EmailTone = 'blue' | 'amber' | 'red' | 'green' | 'violet' | 'slate';

export interface EmailFact {
  label: string;
  value: string;
}

export interface EmailSection {
  heading: string;
  /** Plain lines; a line starting with "• " is shown as a card ("Title: details" splits into a bold title and a grey line). */
  lines: string[];
  /** Colour of the section. When left out it is chosen from the heading (overdue is red, done is green …). */
  tone?: EmailTone;
}

/** Vertical bars, one per period (the last one is highlighted). */
export interface EmailChart {
  title: string;
  unit: string;
  bars: { label: string; value: number; current?: boolean }[];
}

/** A big number with a caption, shown side by side in a row. */
export interface EmailStat {
  label: string;
  value: string;
  sub?: string;
  tone?: EmailTone;
}

/** Horizontal bars for comparing a few things. */
export interface EmailBars {
  title: string;
  unit?: string;
  items: { label: string; value: number; max?: number; tone?: EmailTone; note?: string }[];
}

/** One bar split into coloured parts, with a legend (how things are divided). */
export interface EmailStacked {
  title: string;
  parts: { label: string; value: number; tone?: EmailTone }[];
}

/** A segmented meter, like a gauge. */
export interface EmailMeter {
  title: string;
  value: number;
  max: number;
  caption?: string;
  tone?: EmailTone;
}

export interface EmailContent {
  /** The big title in the header. */
  title: string;
  /** Short grey text that mail apps show next to the subject. */
  preheader?: string;
  greeting?: string;
  /** Paragraphs of plain text (blank lines separate paragraphs; "• " lines become a list). */
  body: string;
  facts?: EmailFact[];
  sections?: EmailSection[];
  chart?: EmailChart;
  stats?: EmailStat[];
  bars?: EmailBars;
  stacked?: EmailStacked;
  meter?: EmailMeter;
  button?: { label: string; url: string };
  /** More buttons beside the main one (for example "Mark as complete" and "Move the date"): do it from the mail itself. */
  actions?: { label: string; url: string; tone?: 'green' | 'amber' | 'blue' | 'red' }[];
  /** One plain sentence on what to do next, shown in a soft box above the buttons. */
  next?: string;
  /** A small coloured tag above the title, such as "Reminder" or "Review needed". */
  tag?: { text: string; tone?: 'blue' | 'amber' | 'red' | 'green' };
}

const BRAND = '#3d5bff';
const BRAND_DARK = '#2b45cc';
const INK = '#161a3a';
const BODY = '#3a3f66';
const MUTED = '#7a7fa3';
const LINE = '#e4e6f5';
const SOFT = '#f6f7fe';
const PAGE = '#f1f4ff';
const FONT = "'Manrope','Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const TONES: Record<EmailTone, { solid: string; soft: string; text: string; track: string }> = {
  blue: { solid: '#3d5bff', soft: '#e6ebff', text: '#2b45cc', track: '#d7defc' },
  amber: { solid: '#e8930c', soft: '#fff0d6', text: '#8a5a10', track: '#f6e3bf' },
  red: { solid: '#e2566c', soft: '#ffe3e8', text: '#a3283f', track: '#f8d3da' },
  green: { solid: '#2f9e78', soft: '#dcf4e9', text: '#19694b', track: '#c8ebdb' },
  violet: { solid: '#8a63f0', soft: '#eee7ff', text: '#5a36c4', track: '#e0d6fb' },
  slate: { solid: '#6a6f95', soft: '#eceefc', text: '#4c5178', track: '#dcdff3' },
};

/** A section's colour follows what it says: late things are red, finished things green, waiting things amber. */
export function toneForHeading(heading: string): EmailTone {
  const h = heading.toLowerCase();
  if (/(overdue|late|missed|breach|past due|escalat|risk)/.test(h)) return 'red';
  if (/(finish|done|complete|approved|earned|well)/.test(h)) return 'green';
  if (/(review|waiting|hold|pending|paused|resume|stuck|attention)/.test(h)) return 'amber';
  if (/(idea|tip|suggest|next week|plan)/.test(h)) return 'violet';
  return 'blue';
}

/**
 * The Pulse logo for the top of every email: the same symbol as the app (hosted with the web app as /pulse-logo.png, because mail apps do
 * not show SVG or embedded images). Without a known web address it falls back to a plain blue square with a heartbeat mark.
 */
function logoHtml(size = 40): string {
  const origin = (process.env.APP_BASE_URL ?? process.env.ALLOWED_ORIGIN ?? '').split(/[,|]/)[0]?.trim().replace(/\/$/, '');
  if (origin) {
    return `<img src="${escapeHtml(origin)}/pulse-logo.png" width="${size}" height="${size}" alt="Pulse" style="display:block;border:0;border-radius:${Math.round(size / 3.4)}px">`;
  }
  return `<div style="width:${size}px;height:${size}px;border-radius:${Math.round(size / 3.4)}px;background:${BRAND};text-align:center;font-size:${Math.round(size * 0.55)}px;font-weight:900;color:#ffffff;line-height:${size}px">&#8767;</div>`;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const SPACER = (h: number) => `<tr><td style="height:${h}px;line-height:${h}px;font-size:0">&nbsp;</td></tr>`;
const PANEL = `border-radius:16px;background:${SOFT}`;

/** "Title: details" or "Title — details" → a bold title and a grey detail line. */
function splitLine(line: string): { title: string; meta: string } {
  const m = /^(.*?)(?::\s|\s[—–]\s)(.+)$/.exec(line);
  return m ? { title: m[1], meta: m[2] } : { title: line, meta: '' };
}

/** Turns plain text into paragraphs and task rows. */
function renderText(text: string, tone: EmailTone = 'blue'): string {
  const t = TONES[tone];
  const blocks = text.split(/\n{2,}/).map((b) => b.split('\n').filter((l) => l.trim() !== ''));
  return blocks
    .filter((b) => b.length > 0)
    .map((lines) => {
      const bullets = lines.filter((l) => l.startsWith('• '));
      if (bullets.length === lines.length) {
        return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 4px">${lines
          .map((l) => {
            const { title, meta } = splitLine(l.slice(2));
            return `<tr><td style="padding:12px 16px;${PANEL}"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td width="18" valign="top" style="width:18px;padding-top:6px"><div style="width:8px;height:8px;border-radius:4px;background:${t.solid};font-size:0;line-height:0">&nbsp;</div></td><td><div style="font-size:14px;line-height:20px;font-weight:700;color:${INK}">${escapeHtml(title)}</div>${meta ? `<div style="margin-top:2px;font-size:12.5px;line-height:18px;color:${MUTED}">${escapeHtml(meta)}</div>` : ''}</td></tr></table></td></tr>${SPACER(6)}`;
          })
          .join('')}</table>`;
      }
      return `<p style="margin:0 0 14px;font-size:15px;line-height:24px;color:${BODY}">${lines.map(escapeHtml).join('<br>')}</p>`;
    })
    .join('');
}

function heading(text: string, tone: EmailTone = 'blue', count?: number): string {
  const t = TONES[tone];
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:26px 0 10px"><tr>
    <td style="font-size:11.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${MUTED}">${escapeHtml(text)}</td>
    ${count !== undefined ? `<td align="right"><span style="display:inline-block;min-width:22px;padding:2px 10px;border-radius:999px;background:${t.soft};color:${t.text};font-size:12px;font-weight:800;text-align:center">${count}</span></td>` : ''}
  </tr></table>`;
}

function statsHtml(stats: EmailStat[]): string {
  const list = stats.slice(0, 4);
  if (list.length === 0) return '';
  const w = Math.floor(100 / list.length);
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:8px 0 4px"><tr>${list
    .map((s, i) => {
      const t = TONES[s.tone ?? 'blue'];
      return `<td width="${w}%" valign="top" style="width:${w}%;padding:${i === 0 ? '0 5px 0 0' : i === list.length - 1 ? '0 0 0 5px' : '0 5px'}"><table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-radius:16px;background:${t.soft}"><tr><td align="left" style="padding:14px 14px"><div style="font-size:26px;line-height:30px;font-weight:800;color:${t.text}">${escapeHtml(s.value)}</div><div style="margin-top:4px;font-size:11px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:${t.text}">${escapeHtml(s.label)}</div>${s.sub ? `<div style="margin-top:2px;font-size:11.5px;color:${MUTED}">${escapeHtml(s.sub)}</div>` : ''}</td></tr></table></td>`;
    })
    .join('')}</tr></table>`;
}

function stackedHtml(s: EmailStacked): string {
  const parts = s.parts.filter((p) => p.value > 0);
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (total <= 0) return '';
  const cells = parts
    .map((p, i) => {
      const pct = Math.max(3, Math.round((p.value / total) * 100));
      const r = `${i === 0 ? '8px' : '0'} ${i === parts.length - 1 ? '8px 8px' : '0 0'} ${i === 0 ? '8px' : '0'}`;
      return `<td width="${pct}%" style="width:${pct}%;height:12px;background:${TONES[p.tone ?? 'blue'].solid};border-radius:${r};font-size:0;line-height:0">&nbsp;</td>`;
    })
    .join('');
  const legend = parts
    .map((p) => `<span style="display:inline-block;margin:8px 14px 0 0;font-size:12px;color:${BODY}"><span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${TONES[p.tone ?? 'blue'].solid};margin-right:6px"></span>${escapeHtml(p.label)} <strong style="color:${INK}">${p.value}</strong></span>`)
    .join('');
  return `${heading(s.title)}<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="${PANEL}"><tr><td style="padding:16px 16px 10px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>${cells}</tr></table>${legend}</td></tr></table>`;
}

function barsHtml(b: EmailBars): string {
  if (b.items.length === 0) return '';
  const max = Math.max(1, ...b.items.map((i) => i.max ?? i.value));
  const rows = b.items
    .map((i) => {
      const t = TONES[i.tone ?? 'blue'];
      const pct = Math.max(2, Math.min(100, Math.round((i.value / (i.max ?? max)) * 100)));
      return `<tr><td style="padding:8px 0 0"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td style="font-size:13px;font-weight:700;color:${INK}">${escapeHtml(i.label)}</td><td align="right" style="font-size:13px;font-weight:800;color:${t.text}">${escapeHtml(String(i.value))}${b.unit ? ` <span style="font-weight:600;color:${MUTED}">${escapeHtml(b.unit)}</span>` : ''}</td></tr></table>
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:5px"><tr><td width="${pct}%" style="width:${pct}%;height:8px;background:${t.solid};border-radius:6px;font-size:0;line-height:0">&nbsp;</td><td style="height:8px;background:${t.track};border-radius:6px;font-size:0;line-height:0">&nbsp;</td></tr></table>${i.note ? `<div style="margin-top:3px;font-size:11.5px;color:${MUTED}">${escapeHtml(i.note)}</div>` : ''}</td></tr>`;
    })
    .join('');
  return `${heading(b.title)}<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="${PANEL}"><tr><td style="padding:6px 16px 16px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%">${rows}</table></td></tr></table>`;
}

function meterHtml(m: EmailMeter): string {
  const t = TONES[m.tone ?? 'blue'];
  const SEGMENTS = 20;
  const filled = Math.max(0, Math.min(SEGMENTS, Math.round((m.value / Math.max(0.0001, m.max)) * SEGMENTS)));
  const cells = Array.from({ length: SEGMENTS }, (_, i) => `<td width="5%" style="width:5%;padding:0 1px"><div style="height:14px;border-radius:7px;background:${i < filled ? t.solid : t.track};font-size:0;line-height:0">&nbsp;</div></td>`).join('');
  return `${heading(m.title, m.tone ?? 'blue')}<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="${PANEL}"><tr><td style="padding:16px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>${cells}</tr></table><div style="margin-top:10px;font-size:12.5px;color:${MUTED}"><strong style="color:${t.text};font-size:15px">${escapeHtml(String(m.value))}</strong> of ${escapeHtml(String(m.max))}${m.caption ? ` · ${escapeHtml(m.caption)}` : ''}</div></td></tr></table>`;
}

function columnChartHtml(chart: EmailChart): string {
  if (chart.bars.length === 0) return '';
  const max = Math.max(1, ...chart.bars.map((b) => b.value));
  const avg = chart.bars.reduce((a, b) => a + b.value, 0) / chart.bars.length;
  const H = 120;
  const cols = chart.bars
    .map((b) => {
      const h = b.value > 0 ? Math.max(5, Math.round((b.value / max) * H)) : 3;
      const fill = b.current ? `background:${BRAND}` : `background:#cfd8ff`;
      return `<td align="center" valign="bottom" style="padding:0 5px;height:${H + 24}px"><div style="font-size:11px;font-weight:800;color:${b.current ? BRAND_DARK : MUTED};padding-bottom:3px">${b.value > 0 ? escapeHtml(String(b.value)) : ''}</div><div style="height:${h}px;${fill};border-radius:8px 8px 3px 3px;font-size:0;line-height:0">&nbsp;</div></td>`;
    })
    .join('');
  const labels = chart.bars
    .map((b) => `<td align="center" style="padding:8px 4px 0;font-size:10.5px;color:${b.current ? BRAND_DARK : MUTED};font-weight:${b.current ? 800 : 500}">${escapeHtml(b.label)}</td>`)
    .join('');
  const last = chart.bars[chart.bars.length - 1];
  const prev = chart.bars.length > 1 ? chart.bars[chart.bars.length - 2] : undefined;
  const delta = prev ? Math.round((last.value - prev.value) * 10) / 10 : 0;
  const deltaChip = prev
    ? `<span style="display:inline-block;margin-left:8px;padding:2px 10px;border-radius:999px;font-size:11.5px;font-weight:800;background:${delta >= 0 ? TONES.green.soft : TONES.red.soft};color:${delta >= 0 ? TONES.green.text : TONES.red.text}">${delta >= 0 ? '▲ +' : '▼ '}${delta}</span>`
    : '';
  return `${heading(chart.title)}<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="${PANEL}"><tr><td style="padding:16px 14px 12px"><div style="margin:0 0 6px 4px;font-size:12px;color:${MUTED}">Average <strong style="color:${INK}">${Math.round(avg * 10) / 10}</strong> ${escapeHtml(chart.unit)} per period · latest <strong style="color:${BRAND_DARK}">${last.value}</strong>${deltaChip}</div><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>${cols}</tr><tr>${labels}</tr></table></td></tr></table><p style="margin:8px 0 10px;font-size:11px;color:${MUTED}">The dark blue bar is the latest period. Values are ${escapeHtml(chart.unit)}.</p>`;
}

export function renderEmailHtml(c: EmailContent): string {
  const tagTone = TONES[c.tag?.tone ?? 'blue'];
  const facts = (c.facts ?? []).filter((f) => f.value && String(f.value).trim() !== '');
  // a mail about one task shows it as a card: its name large, everything else as short lines under it
  const subject = facts.find((f) => f.label === 'Task' || f.label === 'Customer');
  const factsHtml = subject
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 4px;${PANEL}"><tr><td style="padding:16px 18px">
        <div style="font-size:17px;line-height:24px;font-weight:800;color:${INK}">${escapeHtml(String(subject.value))}</div>
        ${facts.filter((f) => f !== subject).map((f) => `<div style="margin-top:6px;font-size:13.5px;line-height:20px;color:${BODY}"><span style="color:${MUTED}">${escapeHtml(f.label)}</span>&nbsp; <strong style="color:${INK}">${escapeHtml(String(f.value))}</strong></div>`).join('')}
      </td></tr></table>`
    : facts.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:8px 0 18px;${PANEL}">${facts
        .map(
          (f, i) =>
            `<tr><td style="padding:11px 16px;width:34%;font-size:11.5px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:${MUTED};${i > 0 ? `border-top:1px solid ${LINE};` : ''}vertical-align:top">${escapeHtml(f.label)}</td><td style="padding:11px 16px;font-size:14px;color:${INK};font-weight:600;${i > 0 ? `border-top:1px solid ${LINE};` : ''}">${escapeHtml(String(f.value))}</td></tr>`,
        )
        .join('')}</table>`
    : '';

  const sections = (c.sections ?? []).filter((s) => s.lines.length > 0);
  // when several lists are shown and no tiles were given, summarise them: one tile per list, and one bar showing how the work is split
  const autoStats = sections.length >= 2 && !c.stats;
  const autoStacked = sections.length >= 2 && !c.stacked;
  const stats = c.stats ?? (autoStats ? sections.slice(0, 4).map((s) => ({ label: s.heading, value: String(s.lines.length), tone: s.tone ?? toneForHeading(s.heading) })) : []);
  const stacked = c.stacked ?? (autoStacked ? { title: 'How it adds up', parts: sections.map((s) => ({ label: s.heading, value: s.lines.length, tone: s.tone ?? toneForHeading(s.heading) })) } : undefined);

  const sectionsHtml = sections
    .map((s) => {
      const tone = s.tone ?? toneForHeading(s.heading);
      return `${heading(s.heading, tone, s.lines.filter((l) => l.startsWith('• ')).length || undefined)}${renderText(s.lines.join('\n'), tone)}`;
    })
    .join('');

  // one row of buttons: the first thing to do is solid, the other choices are outlined; opening the app is then only a link
  const solid = (label: string, url: string, bg: string) => `<a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:800;color:#ffffff;background:${bg};border:1px solid ${bg};text-decoration:none;border-radius:999px">${escapeHtml(label)}</a>`;
  const outline = (label: string, url: string) => `<a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:800;color:${INK};background:#ffffff;border:1px solid #c9cdea;text-decoration:none;border-radius:999px">${escapeHtml(label)}</a>`;
  const actions = c.actions ?? [];
  const row = actions.length
    ? actions.map((a, i) => (i === 0 ? solid(a.label, a.url, TONES[a.tone ?? 'blue'].text) : outline(a.label, a.url)))
    : c.button
      ? [solid(c.button.label, c.button.url, BRAND)]
      : [];
  const buttonsHtml = row.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 0"><tr><td>${row.map((b) => `<span style="display:inline-block;margin:0 8px 8px 0">${b}</span>`).join('')}</td></tr></table>`
    : '';
  const linkHtml = actions.length && c.button
    ? `<p style="margin:6px 0 0;font-size:13.5px"><a href="${escapeHtml(c.button.url)}" style="color:${BRAND};font-weight:800;text-decoration:none">${escapeHtml(c.button.label)} in Pulse &rarr;</a></p>`
    : '';
  const tag = c.tag
    ? `<span style="display:inline-block;padding:5px 13px;border-radius:999px;background:${tagTone.soft};color:${tagTone.text};font-size:11px;font-weight:800;letter-spacing:.07em;text-transform:uppercase">${escapeHtml(c.tag.text)}</span>`
    : '';
  const nextHtml = c.next
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:20px 0 4px"><tr><td style="padding:14px 18px;border-radius:16px;background:${TONES.blue.soft};font-size:14px;line-height:21px;color:${BRAND_DARK}"><strong>What to do:</strong> ${escapeHtml(c.next)}</td></tr></table>`
    : '';
  const origin = (process.env.APP_BASE_URL ?? process.env.ALLOWED_ORIGIN ?? '').split(/[,|]/)[0]?.trim().replace(/\/$/, '');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(c.title)}</title></head>
<body style="margin:0;padding:0;background:${PAGE};font-family:${FONT}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(c.preheader ?? c.title)}</span>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:${PAGE}"><tr><td align="center" style="padding:32px 12px">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px">
    <tr><td style="background:#ffffff;border:1px solid ${LINE};border-radius:24px;padding:30px 32px 26px">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>
        <td width="36" style="width:36px;line-height:0;font-size:0">${logoHtml(34)}</td>
        <td style="padding-left:10px;font-size:18px;font-weight:800;color:${INK};letter-spacing:-.01em">Pulse</td>
        <td align="right">${tag}</td>
      </tr></table>
      <div style="height:24px;line-height:24px;font-size:0">&nbsp;</div>
      <h1 style="margin:0;font-size:22px;line-height:30px;font-weight:800;color:${INK};letter-spacing:-.015em">${escapeHtml(c.title)}</h1>
      ${c.greeting ? `<p style="margin:8px 0 0;font-size:15px;line-height:22px;color:${MUTED}">${escapeHtml(c.greeting)}</p>` : ''}
      <div style="height:20px;line-height:20px;font-size:0">&nbsp;</div>
      ${renderText(c.body)}
      ${statsHtml(stats)}
      ${factsHtml}
      ${c.meter ? meterHtml(c.meter) : ''}
      ${c.chart ? columnChartHtml(c.chart) : ''}
      ${c.bars ? barsHtml(c.bars) : ''}
      ${stacked ? stackedHtml(stacked) : ''}
      ${sectionsHtml}
      ${nextHtml}
      ${buttonsHtml}
      ${linkHtml}
      <div style="height:22px;line-height:22px;font-size:0;border-bottom:1px solid ${LINE}">&nbsp;</div>
      <p style="margin:16px 0 0;font-size:12px;line-height:19px;color:${MUTED}">You choose which emails you get under <strong style="color:${BODY}">Settings → Notifications</strong>.${origin ? ` <a href="${escapeHtml(origin)}/settings" style="color:${BRAND};font-weight:700;text-decoration:none">Open settings</a>` : ''}</p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}
