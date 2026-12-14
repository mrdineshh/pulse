import { useEffect } from 'react';
import { PulseMark } from '../PulseLogo';
import { usePageLoader } from '../../lib/motion/pageLoader';
import { useStage } from './PageStage';

/**
 * The one way a page, tab or panel says that its data is on the way.
 *
 * While a page has not arrived yet, this keeps it off screen and the single page loader waits in the middle of the window. On a page that
 * is already showing (a list being changed), or for a small panel (compact), the mark waits in the middle of that space.
 */
export function ContentLoader({ compact = false, label }: { compact?: boolean; label?: string }) {
  const stage = useStage();
  const wholePage = !compact && !stage?.ready;
  const hold = stage?.hold;
  const holding = !compact && !!stage && !stage.ready;
  useEffect(() => (holding && hold ? hold() : undefined), [holding]);
  usePageLoader(wholePage, label);

  if (wholePage) return <div className="pm-space" aria-hidden="true" />;
  return (
    <div className={`pm-panel ${compact ? 'pm-compact' : 'pm-wide'}`} role="status" aria-live="polite" aria-label={label ?? 'Loading'}>
      <PulseMark size={compact ? 52 : 76} />
      {label && <p className="pm-label">{label}</p>}
    </div>
  );
}
