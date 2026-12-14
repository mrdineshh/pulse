/**
 * The top of a page: a soft pastel banner with an icon tile, the title, a quiet subtitle and the page's actions on the right.
 * Every page that uses it gets the same banner, so pages read as one family.
 */
export function PageHeader({ title, subtitle, actions, icon, keepTitle }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode; icon?: React.ReactNode; /** the title is not the page's name (a report's own name): keep it on phones */ keepTitle?: boolean }) {
  return (
    <div className={`page-banner ${keepTitle ? '' : 'm-plain'}`}>
      <div className="flex items-center gap-3.5 min-w-0">
        {icon && <span className="page-banner-ico">{icon}</span>}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0">
          <h1>{title}</h1>
          {subtitle && <p className="text-[13px]" style={{ color: 'var(--ink-2)' }}>{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="relative z-10 flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
