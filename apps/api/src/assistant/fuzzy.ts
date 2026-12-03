/**
 * Forgiving name matching for the assistant, so a typing slip never hides the right person, task or department.
 * It copes with missing, extra, swapped or wrong letters, words in a different order, missing spaces or dots, upper and lower case, accents,
 * and a part of a name instead of the whole (a first name, a surname, the start of an email).
 */

/** Lower case, no accents, letters and digits only, single spaces. */
export function normalise(text: string): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Edit distance where swapping two neighbouring letters counts as one slip (Damerau-Levenshtein, optimal string alignment). */
export function editDistance(a: string, b: string, cap = 99): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    rows.push(new Array<number>(b.length + 1).fill(0));
    rows[i][0] = i;
  }
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

/** 0 to 1: how alike two single words are. A start of a word counts fully; a slip or two costs a little. */
function wordScore(q: string, w: string): number {
  if (!q || !w) return 0;
  if (q === w) return 1;
  if (q.length >= 2 && w.startsWith(q)) return 0.95;
  if (q.length >= 3 && w.includes(q)) return 0.85;
  const longest = Math.max(q.length, w.length);
  const d = editDistance(q, w, Math.ceil(longest / 2));
  if (d > Math.ceil(longest / 2)) return 0;
  // short words allow one slip, longer words two
  const allowed = longest <= 4 ? 1 : longest <= 8 ? 2 : 3;
  if (d > allowed) return 0;
  return Math.max(0, 1 - d / longest);
}

/**
 * How well a typed phrase matches a name, 0 to 1. Every typed word must find a similar word in the name (in any order); the typed text with
 * spaces and dots removed is also compared with the whole name, so "sujeethk", "sujeeth.k" and "k sujeeth" all find "Sujeeth K".
 */
export function matchScore(query: string, candidate: string): number {
  const q = normalise(query);
  const c = normalise(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1;
  const qWords = q.split(' ');
  const cWords = c.split(' ');
  let total = 0;
  for (const qw of qWords) total += Math.max(...cWords.map((cw) => wordScore(qw, cw)), 0);
  const byWords = total / qWords.length;
  // missing or extra spaces: compare the squashed forms
  const squashedQ = q.replace(/ /g, '');
  const squashedC = c.replace(/ /g, '');
  const bySquash = squashedC.includes(squashedQ) && squashedQ.length >= 3 ? 0.9 : wordScore(squashedQ, squashedC) * 0.95;
  // a phrase that is only part of a long title still counts when every word is there
  return Math.max(byWords, bySquash);
}

export interface Ranked<T> {
  item: T;
  score: number;
}

/** The best matches first, only those that are close enough. */
export function bestMatches<T>(query: string, items: T[], textOf: (item: T) => string | string[], opts: { threshold?: number; limit?: number } = {}): Ranked<T>[] {
  const threshold = opts.threshold ?? 0.6;
  const out: Ranked<T>[] = [];
  for (const item of items) {
    const texts = ([] as string[]).concat(textOf(item));
    const score = Math.max(...texts.map((t) => matchScore(query, t)), 0);
    if (score >= threshold) out.push({ item, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 5);
}

/** Smallest number of slips needed to find `needle` somewhere inside `hay` (free start and end in hay). */
export function approxContainsDistance(needle: string, hay: string): number {
  const m = needle.length;
  if (!m) return 0;
  let prev = new Array<number>(m + 1);
  for (let i = 0; i <= m; i++) prev[i] = i;
  let best = prev[m];
  for (let j = 1; j <= hay.length; j++) {
    const cur = new Array<number>(m + 1);
    cur[0] = 0; // a match may start anywhere in hay
    for (let i = 1; i <= m; i++) {
      const cost = needle[i - 1] === hay[j - 1] ? 0 : 1;
      cur[i] = Math.min(prev[i] + 1, cur[i - 1] + 1, prev[i - 1] + cost);
    }
    best = Math.min(best, cur[m]);
    prev = cur;
  }
  return best;
}

/** Words that only say "this is about a team" and never belong to a department name. */
const DEPT_FILLER = new Set(['team', 'teams', 'department', 'departments', 'dept', 'depts', 'the', 'group', 'of', 'in', 'for', 'org', 'organisation', 'organization', 'my', 'our', 'a']);

/**
 * The department a person meant, however they typed it: any case, with or without hyphens and spaces ("gcp presales" for "GCP-Pre-sales"),
 * with the word team or department added, with typing slips ("preslaes"), or just a part of the name ("tech", "support"). Null when nothing is close.
 */
/** The words of a typed department name without the filler (team, department, the...). */
export function departmentWords(text: string): string {
  return normalise(text).split(' ').filter((w) => w && !DEPT_FILLER.has(w)).join(' ');
}

export function matchDepartment<T extends { id: string; name: string }>(wanted: string, all: T[]): T | null {
  const raw = (wanted ?? '').trim();
  if (!raw) return null;
  const exact = all.find((d) => d.id === raw || d.name.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;
  const words = normalise(raw).split(' ').filter((w) => w && !DEPT_FILLER.has(w));
  const q = words.join(' ');
  if (!q) return null;
  const squashedQ = q.replace(/ /g, '');
  let best: { d: T; score: number } | null = null;
  for (const d of all) {
    const c = normalise(d.name);
    const squashedC = c.replace(/ /g, '');
    let score = Math.max(matchScore(q, d.name), 0);
    if (c === q || squashedC === squashedQ) score = 1;
    else if (squashedQ.length >= 4) {
      // a slip or two inside a longer name, with the rest of the name around it ("preslaes" inside "gcp pre sales")
      const dist = approxContainsDistance(squashedQ, squashedC);
      const allowed = Math.max(1, Math.ceil(squashedQ.length / 4));
      if (dist <= allowed) score = Math.max(score, 0.9 - 0.1 * dist);
    }
    // a name that is exactly one of the typed words wins over a longer name that merely contains it ("sales" is Sales, not Inside Sales Representatives)
    if (words.length === 1 && c.split(' ').length === 1 && c === words[0]) score = Math.max(score, 0.98);
    // among equals the shorter name is the closer one
    const tie = score - c.length * 1e-4;
    if (score >= 0.55 && (!best || tie > best.score)) best = { d, score: tie };
  }
  return best?.d ?? null;
}
