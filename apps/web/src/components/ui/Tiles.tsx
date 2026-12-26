import type { ComponentType, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CountUp } from './CountUp';

export type Figure = { label: string; value: ReactNode; note: ReactNode; color: 'brand' | 'violet' | 'green' | 'amber' | 'coral'; icon: ComponentType<{ className?: string }>; to?: string };

/** The row of figures at the top of a page. A number counts up; anything else shows as given. */
export function Tiles({ figures, plain }: { figures: Figure[]; plain?: boolean }) {
  return (
    <div className={plain ? 'tiles' : 'span12 tiles bright'}>
      {figures.map(({ label, value, note, color, icon: Icon, to }) => {
        const body = (
          <>
            <span className="orb"><Icon className="i" /></span>
            <span><b>{typeof value === 'number' ? <CountUp value={value} /> : value}</b><span className="t">{label}</span><span className="n">{note}</span></span>
          </>
        );
        const style = { ['--c' as string]: `var(--${color})` };
        return to
          ? <Link key={label} className="tile" style={style} to={to}>{body}</Link>
          : <div key={label} className="tile" style={style}>{body}</div>;
      })}
    </div>
  );
}
