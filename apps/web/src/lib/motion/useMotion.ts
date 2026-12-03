import { useEffect } from 'react';

/**
 * Makes anything that fills in a percentage grow from empty: every thin bar whose width is a percentage (progress, score and hour bars) and
 * every ring drawn with a dash length. It watches the page area, so a bar that appears later (after its data arrives) grows too. Each bar
 * is handled once. "Reduce motion" turns the animation off in the stylesheet.
 */
export function useBarMotion(root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const handle = (node: Element) => {
      if (!(node instanceof HTMLElement || node instanceof SVGElement)) return;
      // thin bars: an element whose inline width is a percentage, inside a short clipped track
      const bars = node instanceof HTMLElement && /width:\s*[\d.]+%/.test(node.getAttribute('style') ?? '') ? [node] : [];
      node.querySelectorAll?.('[style*="width"]').forEach((n) => { if (n instanceof HTMLElement && /width:\s*[\d.]+%/.test(n.getAttribute('style') ?? '')) bars.push(n); });
      for (const b of bars) {
        if (b.dataset.grown) continue;
        const parent = b.parentElement;
        if (!parent) continue;
        const h = b.getBoundingClientRect().height;
        const clipped = getComputedStyle(parent).overflow !== 'visible';
        if (h > 0 && h <= 22 && clipped && !b.classList.contains('neu-progress-fill')) { b.dataset.grown = '1'; b.classList.add('grow-x'); }
      }
      // rings: a circle with a dash array (the score dial)
      const rings = node instanceof SVGElement && node.tagName === 'circle' ? [node] : [];
      node.querySelectorAll?.('circle[stroke-dasharray]').forEach((n) => rings.push(n as SVGElement));
      for (const c of rings) {
        if ((c as unknown as HTMLElement).dataset?.grown) continue;
        const dash = c.getAttribute('stroke-dasharray');
        const len = dash ? parseFloat(dash.split(/[ ,]+/)[0]) : 0;
        const total = dash ? dash.split(/[ ,]+/).reduce((a, x) => a + (parseFloat(x) || 0), 0) : 0;
        if (!total) continue;
        (c as unknown as HTMLElement).dataset.grown = '1';
        c.style.setProperty('--ring-len', String(total));
        c.classList.add('grow-ring');
        void len;
      }
    };
    const scan = () => handle(el);
    scan();
    const mo = new MutationObserver((list) => { for (const m of list) m.addedNodes.forEach((n) => { if (n.nodeType === 1) handle(n as Element); }); });
    mo.observe(el, { childList: true, subtree: true });
    // a bar that is already there when a page changes
    const t = window.setTimeout(scan, 400);
    return () => { mo.disconnect(); window.clearTimeout(t); };
  }, [root]);
}
