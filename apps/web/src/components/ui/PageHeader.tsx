/**
 * The top of a page: a deep blue banner (styles/pulse.css) with an icon tile, the title, a quiet subtitle and the page's actions on the right.
 * Every page that uses it gets the same banner, so pages read as one family.
 */
export function PageHeader({ title, subtitle, actions, icon, keepTitle }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode; icon?: React.ReactNode; /** the title is not the page's name (a report's own name): keep it on phones */ keepTitle?: boolean }) {
  return (
    <div className={`head card banner ${keepTitle ? '' : 'm-plain'}`}>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        {icon && <span className="emblem">{icon}</span>}
        <div className="min-w-0">
          <h1>{title}</h1>
          {subtitle && <p className="muted">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}
