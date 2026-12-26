/**
 * The look of every email Pulse sends, matching the app: a soft blue page, a navy banner card carrying the Pulse mark and the title, then
 * white cards with pastel number tiles, bar and meter charts, task cards edged in their colour and round buttons. Email apps ignore most CSS
 * and run no scripts, so everything is table-based with inline styles, and every chart is drawn with table cells (it shows the same in Gmail,
 * Outlook and phone apps, with no images to download). Gradients and shadows are extras: without them the solid colours still hold.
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
  /** false: no summary bar, even when the mail has several lists. */
  stacked?: EmailStacked | false;
  meter?: EmailMeter;
  button?: { label: string; url: string };
  /** More buttons beside the main one (for example "Mark as complete" and "Move the date"): do it from the mail itself. */
  actions?: { label: string; url: string; tone?: 'green' | 'amber' | 'blue' | 'red' }[];
  /** One plain sentence on what to do next, shown in a soft box above the buttons. */
  next?: string;
  /** A small coloured tag above the title, such as "Reminder" or "Review needed". */
  tag?: { text: string; tone?: 'blue' | 'amber' | 'red' | 'green' };
}

const BRAND = '#1d5bd8';
const BRAND_DARK = '#1a4db3';
const NAVY = '#123a92';
const INK = '#0f1a2e';
const BODY = '#3a465c';
const MUTED = '#667085';
const LINE = '#e3e8f2';
const SOFT = '#f2f6fd';
const PAGE = '#eef3fc';
const FONT = "'Figtree','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SHADOW = 'box-shadow:0 10px 28px -18px rgba(15,42,100,.35)';

const TONES: Record<EmailTone, { solid: string; soft: string; text: string; track: string }> = {
  blue: { solid: '#1d5bd8', soft: '#e8f0fe', text: '#1a4db3', track: '#d6e3fb' },
  amber: { solid: '#e08a0b', soft: '#fdf1da', text: '#8a5806', track: '#f6e2b8' },
  red: { solid: '#d9485f', soft: '#fdeaed', text: '#a3243a', track: '#f7d2d8' },
  green: { solid: '#1f9d63', soft: '#e3f6ec', text: '#14714a', track: '#c7ead8' },
  violet: { solid: '#7c5ce0', soft: '#efeafd', text: '#5334b8', track: '#ded4f8' },
  slate: { solid: '#667085', soft: '#eef1f6', text: '#475067', track: '#dce1ea' },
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
const PANEL = `border-radius:18px;background:#ffffff;border:1px solid ${LINE};border-collapse:separate;${SHADOW}`;
/** A white card with a coloured left edge: task rows, the task a mail is about, and the What to do note. */
const edged = (color: string, bg = '#ffffff') => `border-collapse:separate;border-radius:16px;background:${bg};border:1px solid ${LINE};border-left:4px solid ${color}`;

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
            return `<tr><td><table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="${edged(t.solid)}"><tr><td style="padding:14px 18px"><div style="font-size:15px;line-height:22px;font-weight:800;color:${INK}">${escapeHtml(title)}</div>${meta ? `<div style="margin-top:8px"><span style="display:inline-block;padding:3px 11px;border-radius:8px;background:${t.soft};color:${t.text};font-size:12.5px;line-height:18px;font-weight:700">${escapeHtml(meta)}</span></div>` : ''}</td></tr></table></td></tr>${SPACER(8)}`;
          })
          .join('')}</table>`;
      }
      return `<p style="margin:0 0 14px;font-size:15px;line-height:24px;color:${BODY}">${lines.map(escapeHtml).join('<br>')}</p>`;
    })
    .join('');
}

function heading(text: string, tone: EmailTone = 'blue', count?: number): string {
  const t = TONES[tone];
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:28px 0 12px"><tr>
    <td width="14" valign="middle" style="width:14px"><div style="width:4px;height:18px;border-radius:2px;background:${t.solid};font-size:0;line-height:0">&nbsp;</div></td>
    <td style="font-size:15px;line-height:22px;font-weight:800;color:${INK}">${escapeHtml(text)}</td>
    ${count !== undefined ? `<td align="right"><span style="display:inline-block;min-width:24px;padding:3px 10px;border-radius:999px;background:${t.soft};color:${t.text};font-size:12px;font-weight:800;text-align:center">${count}</span></td>` : ''}
  </tr></table>`;
}

function statsHtml(stats: EmailStat[]): string {
  const list = stats.slice(0, 4);
  if (list.length === 0) return '';
  // four tiles in one row cannot shrink to a phone screen (the whole mail then runs off the right edge), so four are shown as two rows of two
  const rows = list.length === 4 ? [list.slice(0, 2), list.slice(2)] : [list];
  const anySub = list.some((s) => s.sub);
  const tile = (s: EmailStat, i: number, n: number) => {
    const t = TONES[s.tone ?? 'blue'];
    const w = Math.floor(100 / n);
    return `<td width="${w}%" valign="top" style="width:${w}%;padding:${n === 1 ? '0' : i === 0 ? '0 5px 0 0' : i === n - 1 ? '0 0 0 5px' : '0 5px'}"><table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:separate;border-radius:18px;background:${t.soft};background-image:linear-gradient(160deg,#ffffff 25%,${t.soft} 100%);border:1px solid ${LINE};border-bottom:3px solid ${t.solid};${SHADOW}"><tr><td align="center" style="padding:16px 12px"><div style="font-size:34px;line-height:38px;font-weight:800;color:${t.text};white-space:nowrap">${escapeHtml(s.value)}</div><div style="margin-top:4px;font-size:11px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:${t.text}">${escapeHtml(s.label)}</div>${anySub ? `<div style="margin-top:2px;font-size:11.5px;color:${MUTED}">${s.sub ? escapeHtml(s.sub) : '&nbsp;'}</div>` : ''}</td></tr></table></td>`;
  };
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:8px 0 4px">${rows
    .map((r, ri) => `<tr>${r.map((s, i) => tile(s, i, r.length)).join('')}</tr>${ri < rows.length - 1 ? '<tr><td colspan="2" style="height:10px;line-height:10px;font-size:0">&nbsp;</td></tr>' : ''}`)
    .join('')}</table>`;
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
      const fill = b.current ? `background:${BRAND}` : `background:#c9dbfa`;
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
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 4px;${edged(BRAND, SOFT)}"><tr><td style="padding:18px 20px">
        <div style="font-size:18px;line-height:26px;font-weight:800;color:${INK}">${escapeHtml(String(subject.value))}</div>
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
  // when several lists are shown and no tiles were given, give one number tile per list
  const stats = c.stats ?? (sections.length >= 2 ? sections.slice(0, 4).map((s) => ({ label: s.heading, value: String(s.lines.length), tone: s.tone ?? toneForHeading(s.heading) })) : []);

  const sectionsHtml = sections
    .map((s) => {
      const tone = s.tone ?? toneForHeading(s.heading);
      return `${heading(s.heading, tone, s.lines.filter((l) => l.startsWith('• ')).length || undefined)}${renderText(s.lines.join('\n'), tone)}`;
    })
    .join('');

  // buttons: a lone one is wide; with several, the first is solid and the others outlined, and opening the app is only a link
  const link = (label: string, url: string, style: string) => `<a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 28px;font-size:14.5px;font-weight:800;text-decoration:none;border-radius:999px;${style}">${escapeHtml(label)}</a>`;
  const solid = (label: string, url: string, bg: string, extra = '') => link(label, url, `color:#ffffff;background:${bg};border:1px solid ${bg};${extra}`);
  const actions = c.actions ?? [];
  const row = actions.length
    ? actions.map((a, i) => (i === 0 ? solid(a.label, a.url, TONES[a.tone ?? 'blue'].text) : link(a.label, a.url, `color:${INK};background:#ffffff;border:1px solid #c6d5f5`)))
    : c.button
      ? [solid(c.button.label, c.button.url, BRAND, `display:block;text-align:center;background-image:linear-gradient(135deg,#2f74f0 0%,${BRAND} 100%)`)]
      : [];
  const buttonsHtml = row.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:26px 0 0"><tr><td>${actions.length ? row.map((b) => `<span style="display:inline-block;margin:0 8px 10px 0">${b}</span>`).join('') : row[0]}</td></tr></table>`
    : '';
  const linkHtml = actions.length && c.button
    ? `<p style="margin:6px 0 0;font-size:14px"><a href="${escapeHtml(c.button.url)}" style="color:${BRAND};font-weight:800;text-decoration:none">${escapeHtml(/pulse/i.test(c.button.label) ? c.button.label : `${c.button.label} in Pulse`)} &rarr;</a></p>`
    : '';
  const tag = c.tag
    ? `<span style="display:inline-block;padding:6px 14px;border-radius:999px;background:#ffffff;color:${tagTone.text};font-size:11px;font-weight:800;letter-spacing:.07em;text-transform:uppercase">${escapeHtml(c.tag.text)}</span>`
    : '';
  const nextHtml = c.next
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:24px 0 4px;${edged(BRAND, TONES.blue.soft)}"><tr><td style="padding:16px 18px"><div style="font-size:11.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${BRAND}">What to do</div><div style="margin-top:6px;font-size:14.5px;line-height:22px;color:${INK}">${escapeHtml(c.next)}</div></td></tr></table>`
    : '';
  const origin = (process.env.APP_BASE_URL ?? process.env.ALLOWED_ORIGIN ?? '').split(/[,|]/)[0]?.trim().replace(/\/$/, '');

  // the little rising bars the app's banners carry
  const art = [12, 20, 16, 28, 38]
    .map((h, i) => `<td valign="bottom" style="padding-left:5px"><div style="width:9px;height:${h}px;border-radius:4px;background:${i === 4 ? '#7fb0fb' : '#3563bd'};font-size:0;line-height:0">&nbsp;</div></td>`)
    .join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(c.title)}</title>
<style>@import url('https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700;800&display=swap');
@media (max-width:520px){.px{padding-left:20px!important;padding-right:20px!important}.h1{font-size:22px!important;line-height:29px!important}.art{display:none!important}}</style></head>
<body style="margin:0;padding:0;background:${PAGE};font-family:${FONT}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(c.preheader ?? c.title)}</span>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:${PAGE}"><tr><td align="center" style="padding:28px 12px 36px">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;border-collapse:separate;font-family:${FONT}">
    <tr><td class="px" bgcolor="${NAVY}" style="background:${NAVY};background-image:radial-gradient(60% 130% at 92% 0%,rgba(56,132,255,.55),transparent 70%),linear-gradient(160deg,#0b2161 0%,${NAVY} 55%,#1a4fbe 100%);border-radius:24px;padding:24px 32px 28px;box-shadow:0 18px 36px -20px rgba(11,33,97,.65)">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>
        <td width="40" style="width:40px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#ffffff" style="background:#ffffff;border-radius:12px;padding:5px;line-height:0;font-size:0">${logoHtml(28)}</td></tr></table></td>
        <td style="padding-left:10px;font-size:18px;font-weight:800;color:#ffffff;letter-spacing:-.01em">Pulse</td>
        <td align="right">${tag}</td>
      </tr></table>
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:24px"><tr>
        <td valign="bottom">
          <h1 class="h1" style="margin:0;font-size:26px;line-height:33px;font-weight:800;color:#ffffff;letter-spacing:-.02em">${escapeHtml(c.title)}</h1>
          ${c.greeting ? `<p style="margin:8px 0 0;font-size:15px;line-height:22px;color:#cfe0ff">${escapeHtml(c.greeting)}</p>` : ''}
        </td>
        <td class="art" width="86" valign="bottom" align="right" style="width:86px;padding-left:12px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${art}</tr></table></td>
      </tr></table>
    </td></tr>
    ${SPACER(14)}
    <tr><td class="px" style="background:#ffffff;border:1px solid ${LINE};border-radius:24px;padding:28px 32px 30px;${SHADOW}">
      ${renderText(c.body)}
      ${statsHtml(stats)}
      ${factsHtml}
      ${c.meter ? meterHtml(c.meter) : ''}
      ${c.chart ? columnChartHtml(c.chart) : ''}
      ${c.bars ? barsHtml(c.bars) : ''}
      ${c.stacked ? stackedHtml(c.stacked) : ''}
      ${sectionsHtml}
      ${nextHtml}
      ${buttonsHtml}
      ${linkHtml}
    </td></tr>
    <tr><td align="center" style="padding:20px 24px 0;font-size:12px;line-height:19px;color:${MUTED}">You choose which emails you get under <strong style="color:${BODY}">Settings → Notifications</strong>.${origin ? `<br><a href="${escapeHtml(origin)}/settings" style="display:inline-block;margin-top:10px;padding:7px 16px;border-radius:999px;background:${SOFT};border:1px solid #d6e3fb;color:${BRAND_DARK};font-weight:700;text-decoration:none">Open settings</a>` : ''}</td></tr>
  </table>
</td></tr></table>
</body></html>`;
}
