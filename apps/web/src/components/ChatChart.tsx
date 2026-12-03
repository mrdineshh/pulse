import { useId } from 'react';
import { wrapLabel } from '../lib/utils/wrapLabel';

/**
 * A chart drawn from one line of plain text the assistant writes (the server has already checked it):
 *   [[chart: TYPE | TITLE | SERIES | Label=1,2; Label=3,4]]
 * Drawn as plain SVG in the app colours, so there is nothing to load and nothing in an answer can run.
 */
export interface ChartData {
  type: 'bar' | 'column' | 'line' | 'area' | 'stacked' | 'pie' | 'donut';
  title: string;
  series: string[];
  rows: { label: string; values: number[] }[];
}

export function parseChart(inner: string): ChartData | null {
  const parts = inner.split('|').map((p) => p.trim());
  if (parts.length !== 4) return null;
  const type = parts[0].toLowerCase();
  if (!['bar', 'column', 'line', 'area', 'stacked', 'pie', 'donut'].includes(type)) return null;
  const series = parts[2].split(',').map((s) => s.trim()).filter(Boolean).slice(0, 4);
  if (!parts[1] || !series.length) return null;
  const rows: ChartData['rows'] = [];
  for (const entry of parts[3].split(';')) {
    const at = entry.lastIndexOf('=');
    if (at < 1) continue;
    const values = entry.slice(at + 1).split(',').map((n) => Number(n.trim()));
    if (values.some((n) => !Number.isFinite(n))) continue;
    rows.push({ label: entry.slice(0, at).trim(), values: series.map((_, i) => values[i] ?? 0) });
  }
  if (!rows.length) return null;
  return { type: type as ChartData['type'], title: parts[1], series, rows };
}

const COLORS = ['var(--brand)', 'var(--teal)', 'var(--amber)', 'var(--coral)', 'var(--violet)', 'var(--green)', 'var(--sky)', 'var(--rose)'];
const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });

/** A tidy axis maximum and tick values for the largest number. */
function scale(max: number) {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const pow = Math.pow(10, Math.floor(Math.log10(max)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => max / s <= 5) ?? pow * 10;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
  return { top, ticks };
}

export function ChatChart({ chart }: { chart: ChartData }) {
  const uid = useId();
  const multi = chart.series.length > 1;
  const W = 400;
  return (
    <figure className="ai-chart" aria-label={chart.title}>
      <figcaption className="ai-chart-title">{chart.title}</figcaption>
      {chart.type === 'pie' || chart.type === 'donut' ? <Pie chart={chart} hole={chart.type === 'donut'} /> : chart.type === 'bar' ? <Bars chart={chart} W={W} /> : <Columns chart={chart} W={W} mode={chart.type} uid={uid} />}
      {multi && chart.type !== 'pie' && chart.type !== 'donut' && (
        <div className="ai-legend">
          {chart.series.map((s, i) => (
            <span key={s}><i style={{ background: COLORS[i % COLORS.length] }} />{s}</span>
          ))}
        </div>
      )}
      <details className="ai-chart-data">
        <summary>Show the numbers</summary>
        <table className="ai-table">
          <thead><tr><th>{['line', 'column', 'area', 'stacked'].includes(chart.type) ? 'Period' : 'Name'}</th>{chart.series.map((s) => <th key={s}>{s}</th>)}</tr></thead>
          <tbody>{chart.rows.map((r) => <tr key={r.label}><td>{r.label}</td>{r.values.map((v, i) => <td key={i}>{fmt(v)}</td>)}</tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}

function Bars({ chart, W }: { chart: ChartData; W: number }) {
  const n = chart.series.length;
  const bar = 11;
  const labelW = 150;
  const valueW = 44;
  const charsPerLine = 26;
  const linesOf = (label: string) => wrapLabel(label, charsPerLine, 3);
  const heights = chart.rows.map((r) => Math.max(n * (bar + 2) + 10, linesOf(r.label).length * 12 + 10));
  const H = heights.reduce((a, b) => a + b, 0) + 6;
  const max = Math.max(...chart.rows.flatMap((r) => r.values), 0) || 1;
  const inner = W - labelW - valueW;
  let yAcc = 0;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="ai-svg" role="img">
      {chart.rows.map((r, ri) => {
        const y = yAcc + 4;
        yAcc += heights[ri];
        const lines = linesOf(r.label);
        const block = n * (bar + 2);
        const textTop = y + block / 2 - ((lines.length - 1) * 12) / 2 + 3;
        return (
          <g key={r.label}>
            <text x={labelW - 8} y={textTop} textAnchor="end" className="ai-t">
              {lines.map((ln, i) => <tspan key={i} x={labelW - 8} dy={i === 0 ? 0 : 12}>{ln}</tspan>)}
            </text>
            {r.values.map((v, i) => {
              const w = Math.max(v > 0 ? 2 : 0, (v / max) * inner);
              return (
                <g key={i}>
                  <rect x={labelW} y={y + i * (bar + 2)} width={w} height={bar} rx={3} fill={COLORS[i % COLORS.length]} />
                  <text x={labelW + w + 5} y={y + i * (bar + 2) + bar - 2} className="ai-t ai-v">{fmt(v)}</text>
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

function Columns({ chart, W, mode, uid }: { chart: ChartData; W: number; mode: 'column' | 'line' | 'area' | 'stacked'; uid: string }) {
  const line = mode === 'line' || mode === 'area';
  const stacked = mode === 'stacked';
  const slotMin = 64; // each label gets room for its own name, so the chart grows wider (and scrolls) instead of slanting or shortening names
  const Wd = Math.max(W, chart.rows.length * slotMin + 44);
  const charsPerLine = Math.max(6, Math.floor((slotMin - 6) / 5.4));
  const labelLines = Math.max(1, ...chart.rows.map((r) => wrapLabel(r.label, charsPerLine, 3).length));
  const H = 160 + labelLines * 12;
  const padL = 34, padR = 10, padT = 12, padB = 12 + labelLines * 12 + 8;
  const max = stacked ? Math.max(...chart.rows.map((r) => r.values.reduce((a, b) => a + b, 0)), 0) : Math.max(...chart.rows.flatMap((r) => r.values), 0);
  const { top, ticks } = scale(max);
  const innerW = Wd - padL - padR;
  const innerH = H - padT - padB;
  const y = (v: number) => padT + innerH - (v / top) * innerH;
  const n = chart.rows.length;
  const slot = innerW / n;
  const k = chart.series.length;
  const bw = stacked ? Math.min(34, slot * 0.7) : Math.min(26, (slot * 0.72) / k);
  return (
    <div className="ai-scroll-x">
    <svg viewBox={`0 0 ${Wd} ${H}`} className="ai-svg" style={Wd > W ? { width: Wd, maxWidth: 'none' } : undefined} role="img">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={padL} x2={Wd - padR} y1={y(t)} y2={y(t)} className="ai-grid" />
          <text x={padL - 6} y={y(t) + 3} textAnchor="end" className="ai-t">{fmt(t)}</text>
        </g>
      ))}
      {stacked && chart.rows.map((r, ri) => {
        const x0 = padL + ri * slot + slot / 2 - bw / 2;
        let acc = 0;
        return r.values.map((v, i) => {
          const y1 = y(acc + v);
          const h = Math.max(0, y(acc) - y1);
          acc += v;
          return <rect key={`${ri}-${i}`} x={x0} y={y1} width={bw} height={h} fill={COLORS[i % COLORS.length]}><title>{`${r.label} - ${chart.series[i]}: ${fmt(v)}`}</title></rect>;
        });
      })}
      {!line && !stacked && chart.rows.map((r, ri) => {
        const x0 = padL + ri * slot + slot / 2 - (k * bw) / 2;
        return r.values.map((v, i) => (
          <g key={`${ri}-${i}`}>
            <rect x={x0 + i * bw} y={y(v)} width={bw - 2} height={Math.max(0, padT + innerH - y(v))} rx={3} fill={COLORS[i % COLORS.length]}><title>{`${r.label}: ${fmt(v)}`}</title></rect>
            {k === 1 && n <= 12 && <text x={x0 + i * bw + (bw - 2) / 2} y={y(v) - 4} textAnchor="middle" className="ai-t ai-v">{fmt(v)}</text>}
          </g>
        ));
      })}
      {line && chart.series.map((s, i) => {
        const pts = chart.rows.map((r, ri) => `${padL + ri * slot + slot / 2},${y(r.values[i])}`).join(' ');
        return (
          <g key={`${uid}-${s}`}>
            {mode === 'area' && <polygon points={`${padL + slot / 2},${padT + innerH} ${pts} ${padL + (n - 1) * slot + slot / 2},${padT + innerH}`} fill={COLORS[i % COLORS.length]} opacity={0.16} />}
            <polyline points={pts} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
            {chart.rows.map((r, ri) => (
              <circle key={ri} cx={padL + ri * slot + slot / 2} cy={y(r.values[i])} r={3.2} fill={COLORS[i % COLORS.length]}><title>{`${r.label}: ${fmt(r.values[i])}`}</title></circle>
            ))}
          </g>
        );
      })}
      {chart.rows.map((r, ri) => {
        const cx = padL + ri * slot + slot / 2;
        const ty = H - padB + 14;
        return (
          <text key={ri} x={cx} y={ty} textAnchor="middle" className="ai-t">
            {wrapLabel(r.label, charsPerLine, 3).map((ln, i) => <tspan key={i} x={cx} dy={i === 0 ? 0 : 12}>{ln}</tspan>)}
            <title>{r.label}</title>
          </text>
        );
      })}
    </svg>
    </div>
  );
}

function Pie({ chart, hole }: { chart: ChartData; hole: boolean }) {
  const items = chart.rows.map((r) => ({ label: r.label, value: Math.max(0, r.values[0]) })).filter((r) => r.value > 0);
  const total = items.reduce((a, r) => a + r.value, 0);
  if (!total) return <p className="ai-t" style={{ padding: '.5rem 0' }}>Nothing to show.</p>;
  const R = 54, r0 = hole ? 32 : 0, cx = 62, cy = 62;
  let angle = -Math.PI / 2;
  const arcs = items.map((it, i) => {
    const a = (it.value / total) * Math.PI * 2;
    const a0 = angle, a1 = angle + (items.length === 1 ? a - 0.0001 : a);
    angle += a;
    const p = (rad: number, ang: number) => `${cx + rad * Math.cos(ang)},${cy + rad * Math.sin(ang)}`;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    return { d: `M ${p(R, a0)} A ${R} ${R} 0 ${big} 1 ${p(R, a1)} L ${p(r0, a1)} A ${r0} ${r0} 0 ${big} 0 ${p(r0, a0)} Z`, color: COLORS[i % COLORS.length], ...it };
  });
  return (
    <div className="ai-pie">
      <svg viewBox="0 0 124 124" className="ai-pie-svg" role="img">
        {arcs.map((a) => <path key={a.label} d={a.d} fill={a.color}><title>{`${a.label}: ${fmt(a.value)}`}</title></path>)}
        {hole && <text x={cx} y={cy + 1} textAnchor="middle" className="ai-t ai-v" style={{ fontSize: 11 }}>{fmt(total)}</text>}
        {hole && <text x={cx} y={cy + 12} textAnchor="middle" className="ai-t" style={{ fontSize: 7 }}>total</text>}
      </svg>
      <ul className="ai-pie-legend">
        {arcs.map((a) => (
          <li key={a.label}><i style={{ background: a.color }} /><span>{a.label}</span><b>{fmt(a.value)}</b><em>{Math.round((a.value / total) * 100)}%</em></li>
        ))}
      </ul>
    </div>
  );
}
