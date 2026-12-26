import { useLayoutEffect, useRef } from 'react';
import { calm } from '../../lib/motion/pulse';

/** Put inside a page's wrapper: when the person moves to another page, a still copy of the old one fades away (the mock-up's 160ms leave). */
export function LeavingPage() {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const page = mark.current?.parentElement;
    const from = window.location.pathname;
    return () => {
      if (!page || calm() || window.location.pathname === from) return;
      const box = page.getBoundingClientRect();
      if (!box.width) return;
      const ghost = page.cloneNode(true) as HTMLElement;
      ghost.setAttribute('aria-hidden', 'true');
      ghost.inert = true;
      Object.assign(ghost.style, { position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, margin: '0', pointerEvents: 'none', zIndex: '5' });
      // beside the old page, so it keeps the page's styles
      (page.closest('main') ?? document.body).append(ghost);
      ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease', fill: 'forwards' }).finished.then(() => ghost.remove(), () => ghost.remove());
    };
  }, []);
  return <span ref={mark} hidden />;
}
