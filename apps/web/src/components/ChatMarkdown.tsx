import { Fragment, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { isAllowedAssistantPath } from '../lib/assistantLinks';
import { ChatChart, parseChart } from './ChatChart';

/**
 * Shows the assistant's answer. Only a small, safe set is understood (paragraphs, headings, bullets, numbered lists, tables, bold and underline),
 * and everything is built as plain React text, never as HTML, so nothing in an answer can run or inject anything.
 */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|__(.+?)__/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] !== undefined ? <strong key={i++}>{inline(m[1])}</strong> : <u key={i++}>{inline(m[2])}</u>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isSep = (l: string) => /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes('-');
const cells = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

export function ChatMarkdown({ text }: { text: string }) {
  const navigate = useNavigate();
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const chartLine = /^\s*\[\[\s*chart\s*:([^\]]*)\]\]\s*$/i.exec(line);
    if (chartLine) {
      const data = parseChart(chartLine[1]);
      if (data) blocks.push(<ChatChart key={key++} chart={data} />);
      i++;
      continue;
    }
    const btn = /^\s*\[\[\s*button\s*:\s*(.+?)\s*\|\s*(\/[^\]\s]*)\s*\]\]\s*$/i.exec(line);
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (btn) {
      const buttons: { label: string; path: string }[] = [];
      while (i < lines.length) {
        const m = /^\s*\[\[\s*button\s*:\s*(.+?)\s*\|\s*(\/[^\]\s]*)\s*\]\]\s*$/i.exec(lines[i]);
        if (!m) break;
        if (isAllowedAssistantPath(m[2])) buttons.push({ label: m[1], path: m[2] });
        i++;
      }
      if (buttons.length) blocks.push(<div key={key++} className="ai-actions">{buttons.map((b, n) => <button key={n} type="button" className="btn-primary ai-action" onClick={() => navigate(b.path)}>{b.label}<ArrowUpRight className="w-3.5 h-3.5" /></button>)}</div>);
    } else if (h) {
      blocks.push(<p key={key++} className="ai-h">{inline(h[2])}</p>);
      i++;
    } else if (isRow(line) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isRow(lines[i])) rows.push(cells(lines[i++]));
      blocks.push(
        <div key={key++} className="ai-table-wrap">
          <table className="ai-table">
            <thead><tr>{head.map((c, n) => <th key={n}>{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.map((r, n) => <tr key={n}>{head.map((_, k) => <td key={k}>{inline(r[k] ?? '')}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
    } else if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ''));
      blocks.push(<ul key={key++} className="ai-list">{items.map((t, n) => <li key={n}>{inline(t)}</li>)}</ul>);
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ''));
      blocks.push(<ol key={key++} className="ai-list ai-ol">{items.map((t, n) => <li key={n}>{inline(t)}</li>)}</ol>);
    } else {
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s+/.test(lines[i]) && !/^\s*([-*]|\d+[.)])\s+/.test(lines[i]) && !isRow(lines[i]) && !/^\s*\[\[\s*(button|chart)/i.test(lines[i])) para.push(lines[i++]);
      if (!para.length) { para.push(lines[i++]); }
      blocks.push(<p key={key++} className="ai-p">{para.map((t, n) => <Fragment key={n}>{n > 0 && <br />}{inline(t)}</Fragment>)}</p>);
    }
  }
  return <>{blocks}</>;
}
