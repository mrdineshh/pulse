/**
 * How a page arrives. Its containers (cards, tiles, bars, rows) come into place one after another with one soft movement: from the right
 * when going deeper, from the left when going back, and rising from below otherwise. It is the only entrance effect in the app, so nothing
 * moves twice. It uses the separate `translate` and `scale` properties, so it never disturbs a transform an element already has.
 */
export type Direction = 'deeper' | 'back' | 'same';

const EASE = 'cubic-bezier(.22, 1, .36, 1)';
const FROM: Record<Direction, { translate: string; scale: string }> = {
  deeper: { translate: '28px 0px', scale: '1' },
  back: { translate: '-28px 0px', scale: '1' },
  same: { translate: '0px 18px', scale: '0.985' },
};
/** Rows inside a large container, which follow it in. */
const ROWS = '.task-row, .list-row, .call-row, tbody > tr';
/** What counts as a container when it appears after the page has arrived. */
const LATE = '.neu-card, .task-row, .list-row, .call-row, .user-card, .org-part, .step-card, .ts-day, tbody > tr';

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || typeof Element.prototype.animate !== 'function';
const painted = (colour: string) => !!colour && colour !== 'transparent' && colour !== 'rgba(0, 0, 0, 0)';

/** Does the eye see this as one thing (a card, a table, a button, a line of text), rather than as a mere wrapper around things? */
function isBlock(el: Element, style: CSSStyleDeclaration): boolean {
  if (/^(TABLE|TR|IMG|SVG|CANVAS|BUTTON|A|P|H1|H2|H3|H4|INPUT|TEXTAREA|LABEL)$/i.test(el.tagName)) return true;
  return painted(style.backgroundColor) || style.backgroundImage !== 'none' || style.boxShadow !== 'none' || (parseFloat(style.borderTopWidth) > 0 && painted(style.borderTopColor));
}

/** The containers of a page in reading order, down to where they can be seen without scrolling. */
function blocksOf(root: Element, most = 36): HTMLElement[] {
  const found: HTMLElement[] = [];
  const walk = (parent: Element, depth: number) => {
    for (const child of Array.from(parent.children)) {
      if (found.length >= most) return;
      if (!(child instanceof HTMLElement)) continue;
      const style = getComputedStyle(child);
      if (style.display === 'none' || style.position === 'fixed') continue;
      if (style.display === 'contents') { walk(child, depth); continue; }
      const box = child.getBoundingClientRect();
      if (box.width < 1 || box.height < 1 || box.top > window.innerHeight + 80) continue;
      if (child.children.length > 0 && depth < 7 && !isBlock(child, style)) walk(child, depth + 1);
      else found.push(child);
    }
  };
  walk(root, 0);
  return found;
}

function play(el: Element, direction: Direction, delay: number, duration: number) {
  // only the starting point is given: each element ends exactly as the page draws it
  el.animate([{ opacity: 0, ...FROM[direction], offset: 0 }], { duration, delay, easing: EASE, fill: 'backwards' });
}

/** The loader leaves first (see .pm-leave), and the page follows, so one is never drawn over the other. */
const AFTER_LOADER_MS = 90;

/** Bring a page in. */
export function enterPage(root: HTMLElement, direction: Direction) {
  if (still()) return;
  const wait = document.querySelector('.pm-window') ? AFTER_LOADER_MS : 0;
  blocksOf(root).forEach((block, i) => {
    const delay = wait + Math.min(i, 8) * 24;
    play(block, direction, delay, 300);
    if (block.getBoundingClientRect().height > 150) {
      Array.from(block.querySelectorAll(ROWS))
        .slice(0, 14)
        .forEach((row, j) => play(row, 'same', delay + 40 + j * 14, 260));
    }
  });
}

/** Everything whose place on the page is worth following, so that it can glide when the page changes. */
const TRACKED = `${LATE}, .stat-tile, .kb-card, .hold-note, [data-flip-id]`;
/** Changes this soon after a click or a key are its result (the answer may take a moment to come back). */
const AFTER_ACTION_MS = 6000;
/** Ticking clocks and counting numbers move by themselves already. */
const OWN_MOTION = '.time-pill, .count-up, [data-live], .pm, .pm-panel';

interface Place {
  /** Where it sits inside its nearest tracked container (or the page), so a container and its contents never move twice. */
  x: number;
  y: number;
  within: Element;
  /** Where it sits on the page: used when it has moved from one container to another (a card dragged to another column). */
  pageX: number;
  pageY: number;
}

const keyOf = (el: Element): string | Element => (el as HTMLElement).dataset.flipId ?? (el as HTMLElement).dataset.taskRow ?? el;

/**
 * Keeps a page smooth while it is showing. Whatever a filter, a sort, a tab, a month or a change of stage does to it:
 *  - what is new comes in,
 *  - what stays but moves glides from its old place to its new one,
 *  - words and numbers that change (a status, a count) settle in.
 * Ticking clocks are left alone, and a background refresh moves nothing but what it adds.
 */
export function watchChanges(root: HTMLElement): () => void {
  if (still()) return () => {};
  const mine = (el: Element) => el.closest('.page-stage') === root;
  const tracked = () => Array.from(root.querySelectorAll(TRACKED)).filter(mine);

  const measure = (list = tracked()) => {
    const page = root.getBoundingClientRect();
    const places = new Map<string | Element, Place>();
    for (const el of list.slice(0, 220)) {
      const box = el.getBoundingClientRect();
      const holder = el.parentElement?.closest(TRACKED);
      const within = holder && root.contains(holder) ? holder : root;
      const frame = within === root ? page : within.getBoundingClientRect();
      places.set(keyOf(el), { x: box.left - frame.left, y: box.top - frame.top, within, pageX: box.left - page.left, pageY: box.top - page.top });
    }
    return places;
  };

  let before = measure();
  let actedAt = 0;
  let pressedAt: { x: number; y: number } | null = null;
  let dragged = false;
  const acted = () => { actedAt = performance.now(); before = measure(); };
  const down = (e: PointerEvent) => { pressedAt = { x: e.clientX, y: e.clientY }; dragged = false; acted(); };
  const move = (e: PointerEvent) => { if (pressedAt && Math.abs(e.clientX - pressedAt.x) + Math.abs(e.clientY - pressedAt.y) > 8) dragged = true; };
  const up = () => { pressedAt = null; actedAt = performance.now(); };
  const typed = () => acted();
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  window.addEventListener('keydown', typed, true);
  window.addEventListener('change', typed, true);

  const observer = new MutationObserver((changes) => {
    const added: Element[] = [];
    const reworded = new Set<Element>();
    let taken = false;
    for (const change of changes) {
      if (change.type === 'characterData') {
        const holder = change.target.parentElement;
        if (holder && !holder.closest(OWN_MOTION)) reworded.add(holder);
        continue;
      }
      if (change.removedNodes.length) change.removedNodes.forEach((node) => { if (node instanceof HTMLElement) taken = true; });
      change.addedNodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) { if (change.target instanceof Element) reworded.add(change.target); return; }
        if (!(node instanceof HTMLElement) || !node.isConnected) return;
        if (node.matches(TRACKED)) added.push(node);
        else {
          const inside = Array.from(node.querySelectorAll(TRACKED));
          added.push(...inside);
          // a small piece that was swapped for another (a status chip, a button) settles in like changed words
          if (!inside.length && change.target instanceof Element) reworded.add(node);
        }
      });
    }

    const fromAction = !pressedAt && performance.now() - actedAt < AFTER_ACTION_MS;
    // measuring is only worth it when something came, or when something the person did changed the page (a ticking clock never counts)
    if (!added.length && !(fromAction && (taken || reworded.size))) return;
    const places = measure();
    const arrived = new Set<Element>();

    // what is new comes in
    let order = 0;
    for (const el of added) {
      if (order >= 14) break;
      if (!mine(el) || before.has(keyOf(el))) continue;
      // a container inside one that is already coming in moves with it
      if (added.some((other) => other !== el && other.contains(el) && !other.matches('tbody') && !before.has(keyOf(other)))) continue;
      const box = el.getBoundingClientRect();
      if (box.height < 1 || box.top > window.innerHeight + 80) continue;
      play(el, 'same', order * 34, 400);
      arrived.add(el);
      order += 1;
    }

    if (fromAction) {
      // what stayed but moved glides there (not the card that was just dragged: it is already where it was put)
      if (!dragged) {
        let moved = 0;
        for (const el of tracked()) {
          if (moved >= 40) break;
          const key = keyOf(el);
          const was = before.get(key);
          const now = places.get(key);
          if (!was || !now || arrived.has(el) || (el as HTMLElement).style.transform) continue;
          const sameHolder = was.within === now.within;
          const dx = sameHolder ? was.x - now.x : was.pageX - now.pageX;
          const dy = sameHolder ? was.y - now.y : was.pageY - now.pageY;
          const far = Math.abs(dx) + Math.abs(dy);
          if (far < 4 || far > 1600) continue;
          const box = el.getBoundingClientRect();
          if (box.top > window.innerHeight + 80 || box.bottom < -80) continue;
          el.animate([{ translate: `${dx}px ${dy}px`, offset: 0 }], { duration: 460, easing: EASE });
          moved += 1;
        }
      }
      // changed words and numbers settle in
      let swapped = 0;
      for (const el of reworded) {
        if (swapped >= 24) break;
        if (!(el instanceof HTMLElement) || !el.isConnected || !mine(el) || el.closest(OWN_MOTION) || el.matches('input, textarea, [contenteditable="true"]')) continue;
        if (Array.from(arrived).some((a) => a.contains(el))) continue;
        const box = el.getBoundingClientRect();
        if (box.height < 1 || box.height > 120 || box.top > window.innerHeight || /\d\s?s$/.test(el.textContent?.trim() ?? '')) continue;
        el.animate([{ opacity: 0.15, translate: '0px 6px', offset: 0 }], { duration: 340, easing: EASE });
        swapped += 1;
      }
    }
    before = places;
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });

  return () => {
    observer.disconnect();
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    window.removeEventListener('keydown', typed, true);
    window.removeEventListener('change', typed, true);
  };
}
