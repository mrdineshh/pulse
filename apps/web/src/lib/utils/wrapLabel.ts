/**
 * Splits a label into short lines so a chart axis can show the whole name without slanting it, shortening it with dots or overlapping its
 * neighbours. Breaks at spaces and dashes; a single word longer than a line is cut across lines (never dropped).
 */
export function wrapLabel(label: string, maxChars: number, maxLines = 3): string[] {
  const text = String(label ?? '').trim();
  if (!text) return [''];
  const width = Math.max(4, Math.floor(maxChars));
  const words = text.split(/(?<=[-/])|\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  const push = (s: string) => { lines.push(s); };
  for (let w of words) {
    while (w.length > width) {
      if (line) { push(line); line = ''; }
      push(w.slice(0, width));
      w = w.slice(width);
    }
    const joiner = line && !line.endsWith('-') && !line.endsWith('/') ? ' ' : '';
    if ((line + joiner + w).length <= width) line = line + joiner + w;
    else { push(line); line = w; }
  }
  if (line) push(line);
  if (lines.length <= maxLines) return lines;
  // too long even for the most lines allowed: the last line takes the rest, smaller words kept whole
  const head = lines.slice(0, maxLines - 1);
  return [...head, lines.slice(maxLines - 1).join(' ')];
}
