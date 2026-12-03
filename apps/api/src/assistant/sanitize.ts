import { tidyCharts } from './chart';
/**
 * The assistant must never show emojis, symbols or tags. The model is told so; this is the guarantee: whatever comes back is cleaned before it is sent.
 * Allowed: letters, numbers, normal punctuation and the small Markdown set (headings, bullets, bold, underline, tables).
 */
const ALLOWED_PATHS = [
  /^\/$/,
  /^\/tasks(\?[a-z_=&0-9-]*)?$/i,
  /^\/tasks\/(board|timeline)$/,
  /^\/tasks\/timesheet\/employees(\/[0-9a-f-]{36})?$/i,
  /^\/tasks\/[0-9a-f-]{36}(\/subtasks)?$/i,
  /^\/notifications$/,
  /^\/scorecard(\/[0-9a-f-]{36})?$/i,
  /^\/reports(\/builder)?$/,
  /^\/settings(#requests)?$/,
  /^\/admin(\/[a-z-]+)?$/,
];

/** Buttons the answer may contain: each on its own line, and only to pages of Pulse. Anything else is removed. */
function tidyButtons(s: string): string {
  const out: string[] = [];
  for (const line of s.split(/\r?\n/)) {
    if (!/\[\[\s*button/i.test(line)) { out.push(line); continue; }
    const re = /\[\[\s*button\s*:\s*([^|\]]+?)\s*\|\s*(\/[^\]\s]*)\s*\]\]/gi;
    let m: RegExpExecArray | null;
    const before = line.replace(re, '').trim();
    if (before) out.push(before, '');
    while ((m = re.exec(line))) if (ALLOWED_PATHS.some((r) => r.test(m![2]))) out.push(`[[button: ${m[1].trim()} | ${m[2]}]]`);
  }
  return out.join(String.fromCharCode(10));
}

/** If the model repeats its whole answer twice in a row, keep one copy. */
function dropRepeat(text: string): string {
  const t = text.trim();
  for (const cut of [Math.floor(t.length / 2), Math.ceil(t.length / 2)]) {
    const a = t.slice(0, cut).trim();
    const b = t.slice(cut).trim();
    if (a.length > 40 && a === b) return a;
  }
  const m = /^([\s\S]{40,}?)\1$/.exec(t);
  return m ? m[1].trim() : t;
}

export function cleanAnswer(input: string): string {
  let s = dropRepeat(input ?? '');
  // script and any other tags
  s = s.replace(/<\s*script[\s\S]*?<\s*\/\s*script\s*>/gi, '').replace(/<\/?[a-z][^>]*>/gi, '');
  s = s.replace(/javascript\s*:/gi, '');
  // emojis, pictographs, arrows, dingbats and decorative symbols
  s = s.replace(/[\u{1F000}-\u{1FAFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{2460}-\u{24FF}\u{25A0}-\u{27BF}\u{2900}-\u{297F}\u{2B00}-\u{2BFF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu, '');
  // typographic bullets become Markdown bullets, curly quotes and dashes become plain
  s = s.replace(/^[ \t]*[•●◦‣⁃][ \t]+/gm, '- ');
  s = s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...');
  s = s.replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, '');
  // the assistant must not comment on its own choice of chart type
  s = s.replace(/[^.!?\n]*(is best for|would be (more suitable|better)|is more suitable)[^.!?\n]*[.!?]\s*/gi, '');
  s = tidyCharts(tidyButtons(s));
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
