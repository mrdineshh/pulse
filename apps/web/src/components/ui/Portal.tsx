import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The id of the layer, inside the page's main area (see Shell), where every pop-up and drawer is drawn. */
export const OVERLAY_ROOT_ID = 'overlay-root';

/**
 * Draws its children in the one overlay layer instead of where they are written in the page. A pop-up written inside a card or a section of a
 * page is otherwise trapped in that section's stacking: cards that come later, the side panels and the menu paint over it and the dimmed
 * background only covers part of the screen. In the overlay layer a pop-up always covers the whole app, whatever page or card opens it.
 *
 * Everything in the layer is still inside the main area, so the app-wide styles for buttons and fields apply to it as before. Where there is
 * no main area (sign-in, set-up screens) it falls back to the page body.
 */
export function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.getElementById(OVERLAY_ROOT_ID) ?? document.body);
}
