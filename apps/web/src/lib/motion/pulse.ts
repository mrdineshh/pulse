// The design's effects, as page-wide listeners.
// Only things React does not mind: classes, attributes, styles, animations and small appended elements. Nothing React drew is moved or removed.

import { toast } from '../toast/toast-store';
const EASE = 'cubic-bezier(.2,.8,.2,1)';
export const calm = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || typeof Element.prototype.animate !== 'function';
const anim = (el: Element, frames: Keyframe[], duration: number, extra?: KeyframeAnimationOptions) =>
  calm() ? null : el.animate(frames, { duration, easing: EASE, ...extra });
const hit = (e: Event, selector: string) => (e.target instanceof Element ? e.target.closest<HTMLElement>(selector) : null);

/* ---- tap pill glide: the marker slides from where it was to where you tapped ---- */
interface Box { width: string; height: string; transform: string }
const spots = new Map<string, { to: Box; from?: Box; at?: number }>();
const PILLED = '.seg:not([aria-label=What]), .tabs, .side, .datepop > div, .week, .bubbles';
function pill(group: HTMLElement) {
  const on = group.querySelector<HTMLElement>(':scope > [aria-pressed=true], :scope > [aria-current=page]');
  let mark = group.querySelector<HTMLElement>(':scope > .tpill');
  if (!on) { mark?.remove(); group.classList.remove('gliding'); return; }
  if (!mark) {
    mark = document.createElement('i');
    mark.className = 'tpill';
    mark.setAttribute('aria-hidden', 'true');
    group.append(mark);
    group.classList.add('gliding', 'instant');
    requestAnimationFrame(() => { void group.offsetWidth; group.classList.remove('instant'); });
  }
  if (!on.offsetWidth) return;
  const key = group.dataset.pill ?? (group.matches('.side') ? 'side' : `${location.pathname}|${group.getAttribute('aria-label') ?? group.className.replace(/\b(gliding|instant)\b/g, '').trim()}`);
  const to = { width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px`, transform: `translate(${on.offsetLeft}px, ${on.offsetTop}px)` };
  const was = spots.get(key);
  Object.assign(mark.style, to);
  if (was && was.to.transform !== to.transform) {
    spots.set(key, { from: was.to, to, at: performance.now() });
    anim(mark, [was.to as never, to as never], 340);
  } else {
    // the page was redrawn half way through a glide: the new marker finishes it
    const gone = was?.at ? performance.now() - was.at : 999;
    if (was?.from && gone < 340 && !mark.getAnimations().length) { const a = anim(mark, [was.from as never, to as never], 340); if (a) a.currentTime = gone; }
    spots.set(key, { ...was, to });
  }
}

/* ---- hold to confirm ---- */
function holds() {
  let holding: HTMLElement | null = null;
  let timer = 0;
  let justHeld: HTMLElement | null = null;
  const drop = () => { clearTimeout(timer); holding?.classList.remove('pressing'); holding = null; };
  const press = (b: HTMLElement) => {
    drop();
    holding = b;
    b.classList.add('pressing');
    timer = window.setTimeout(() => { drop(); b.dataset.held = '1'; b.click(); justHeld = b; }, 800);
  };
  addEventListener('pointerdown', (e) => { justHeld = null; const b = hit(e, '.holds:not(:disabled)'); if (b && e.button === 0) press(b); }, true);
  addEventListener('pointerup', drop, true);
  addEventListener('pointercancel', drop, true);
  addEventListener('pointerout', (e) => { if (holding && !holding.contains(e.relatedTarget as Node)) drop(); }, true);
  addEventListener('keydown', (e) => { const b = hit(e, '.holds:not(:disabled)'); if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (!e.repeat) press(b); } }, true);
  addEventListener('keyup', drop, true);
  addEventListener('click', (e) => {
    const b = hit(e, '.holds');
    if (!b) return;
    if (b.dataset.held) { delete b.dataset.held; return; }
    // letting go after a finished hold clicks once more; a short press does nothing
    e.preventDefault();
    e.stopImmediatePropagation();
    if (b === justHeld) justHeld = null;
    else toast.info('Press and hold to confirm.');
  }, true);
}

/* ---- stacked row buttons open and fold softly ---- */
const STACK = '.rowacts, .focus .acts';
type Stacked = HTMLElement & { _open?: boolean; _runs?: Animation[] | null; _moves?: [HTMLElement, Keyframe[]][] | null; _wait?: number };
function measure(box: Stacked): [HTMLElement, Keyframe[]][] {
  const buttons = [...box.children] as HTMLElement[];
  const read = () => buttons.map((b) => { const s = getComputedStyle(b); return { left: `${b.offsetLeft}px`, top: `${b.offsetTop}px`, width: `${b.offsetWidth}px`, paddingLeft: s.paddingLeft, paddingRight: s.paddingRight }; });
  box.classList.add('measuring');
  box.classList.remove('open');
  const shut = read();
  box.classList.add('open');
  const full = read();
  void box.offsetWidth;
  box.classList.remove('measuring');
  return buttons.map((b, i) => [b, [shut[i], full[i]]]);
}
function stack(box: Stacked, open: boolean) {
  if (!!box._open === open) return;
  box._open = open;
  if (!box._runs) {
    if (open || !box._moves) box._moves = measure(box);
    box.classList.add('open', 'moving');
    box._runs = box._moves.map(([b, frames], i) => b.animate(frames, { duration: calm() ? 0 : 420, delay: calm() ? 0 : i * 16, easing: 'cubic-bezier(.4, .1, .2, 1)', fill: 'both' }));
    if (!open) box._runs.forEach((a) => a.finish());
  }
  const run = box._runs;
  run.forEach((a) => { a.playbackRate = open ? 1 : -1; a.play(); });
  Promise.all(run.map((a) => a.finished)).then(() => {
    if (box._runs !== run || box._open !== open) return;
    if (!open) box.classList.remove('open');
    box.classList.remove('moving');
    run.forEach((a) => a.cancel());
    box._runs = null;
  }).catch(() => {});
}
function stacks() {
  const hovers = window.matchMedia('(hover: hover)');
  const later = (box: Stacked, open: boolean) => { clearTimeout(box._wait); box._wait = window.setTimeout(() => box.isConnected && stack(box, open), open ? 60 : 140); };
  const boxOf = (e: Event) => (hovers.matches ? (hit(e, STACK) as Stacked | null) : null);
  addEventListener('pointerover', (e) => { const box = boxOf(e); if (box) later(box, true); });
  addEventListener('pointerout', (e) => { const box = boxOf(e); if (box && !box.contains(e.relatedTarget as Node) && !box.querySelector(':focus-visible')) later(box, false); });
  addEventListener('focusin', (e) => { const box = boxOf(e); if (box && (e.target as Element).matches(':focus-visible')) later(box, true); });
  addEventListener('focusout', (e) => { const box = boxOf(e); if (box && !box.contains(e.relatedTarget as Node) && !box.matches(':hover')) later(box, false); });
}

/* ---- the pointer lights the edge of a card and trails a faint glow; buttons ripple where pressed ---- */
function pointer() {
  const aura = document.createElement('div');
  aura.className = 'aura';
  aura.setAttribute('aria-hidden', 'true');
  document.body.append(aura);
  let last: PointerEvent;
  let frame = 0;
  const follow = () => {
    frame = 0;
    aura.style.opacity = '1';
    aura.style.transform = `translate(${last.clientX}px, ${last.clientY}px)`;
    const card = hit(last, '.card, .wcard, .tile, .dawn, .nrow, .bubble-pick');
    if (card) {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${last.clientX - r.left}px`);
      card.style.setProperty('--my', `${last.clientY - r.top}px`);
    }
  };
  document.addEventListener('pointermove', (e) => { if (calm() || e.pointerType === 'touch') return; last = e; frame ||= requestAnimationFrame(follow); }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { aura.style.opacity = '0'; });
  document.addEventListener('pointerdown', (e) => {
    const b = hit(e, '.btn, .seg button, .nav, .bubble-pick, .areacard, .side a');
    if (!b || calm()) return;
    const r = b.getBoundingClientRect();
    const dot = document.createElement('span');
    dot.className = 'ripple';
    dot.style.left = `${e.clientX - r.left}px`;
    dot.style.top = `${e.clientY - r.top}px`;
    b.append(dot);
    setTimeout(() => dot.remove(), 550);
  });
}

/* ---- button colours: by what the button does; no match is blue ---- */
const TONES: [string, RegExp][] = [['amber', /^(put on hold|hold|pause)\b/i], ['violet', /^(ask|request|remind|open requests|appreciate)\b/i], ['green', /^(mark|approve|yes|complete|resume|reopen)\b/i], ['red', /^(delete|remove|cancel task|cancel request|archive|reject|decline|refuse|turn off|deactivate|sign out)\b/i]];

function dress() {
  document.querySelectorAll<HTMLElement>('.sublist, .logs, .board-list').forEach((b) => { b.style.overscrollBehavior = b.scrollHeight > b.clientHeight ? 'contain' : ''; });
  document.querySelectorAll<HTMLElement>('.btn:not(.primary):not([data-tone])').forEach((b) => { b.dataset.tone = TONES.find(([, re]) => re.test(b.textContent?.trim() ?? ''))?.[0] ?? 'blue'; });
  document.querySelectorAll<HTMLElement>(PILLED).forEach(pill);
  document.querySelectorAll('.empty:not(.greet)').forEach((el) => el.classList.add('greet'));
  document.querySelectorAll<HTMLElement>('.fan:not([data-on])').forEach((f) => {
    f.dataset.on = '1';
    [...f.children].forEach((c, i, all) => (c as HTMLElement).style.setProperty('--i', String(i - (all.length - 1) / 2)));
  });
}

// one tooltip for every chart mark that carries data-tip
function tips() {
  const tip = Object.assign(document.createElement('div'), { className: 'charttip', hidden: true });
  document.body.append(tip);
  addEventListener('pointerover', (e) => {
    const at = (e.target as Element).closest?.('[data-tip]') as HTMLElement | null;
    tip.hidden = !at;
    if (!at) return;
    tip.textContent = at.dataset.tip ?? '';
    const box = at.getBoundingClientRect();
    tip.style.left = `${Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, box.left + box.width / 2 - tip.offsetWidth / 2))}px`;
    tip.style.top = `${Math.max(8, box.top - tip.offsetHeight - 8)}px`;
  });
  addEventListener('scroll', () => { tip.hidden = true; }, true);
}

/* ---- delete collapse: what is taken away folds shut, just before React takes it out ---- */
export function collapse(el: Element | null | undefined): Promise<unknown> {
  if (!el || calm()) return Promise.resolve();
  (el as HTMLElement).style.overflow = 'hidden';
  const gone = el.animate([{ height: `${(el as HTMLElement).offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0, transform: 'translateX(40px)', paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0, minHeight: 0, borderWidth: 0 }], { duration: 360, easing: EASE, fill: 'forwards' });
  // still there a little later (the delete failed): show it again
  setTimeout(() => { if (el.isConnected) { gone.cancel(); (el as HTMLElement).style.overflow = ''; } }, 4000);
  return gone.finished.catch(() => {});
}

/* ---- button to progress: the button fills while it works ---- */
const DOES = /^(save|create|post|add|start|resume|mark|send|log|put on|ask|export|download|run|invite|approve|yes|remind|appreciate|reopen|apply|turn on|connect|test|restore|upload|make|explain)\b/i;
const OPENS = /^(add (call|subtask|days|people)|ask pulse)/i;
function progress() {
  addEventListener('click', (e) => {
    const b = hit(e, 'button.btn, button.btn-primary');
    const word = b?.textContent?.trim() ?? '';
    if (!b || b.matches('.holds, .running, [aria-pressed], [aria-expanded], :disabled') || !DOES.test(word) || OPENS.test(word)) return;
    b.classList.add('running');
    setTimeout(() => b.classList.remove('running'), 900);
  }, true);
}

/* ---- a pop-up form shows how much of it is filled in ---- */
function forms() {
  const count = (e: Event) => {
    const panel = hit(e, '[role=dialog]:not(.sheet), .fixed.inset-0')?.firstElementChild;
    if (!panel) return;
    const fields = [...panel.querySelectorAll<HTMLInputElement>('textarea, input:not([type=search], [type=checkbox], [type=radio], [type=file], [type=hidden])')].filter((f) => f.offsetParent);
    let line = panel.querySelector(':scope > .fillbar');
    if (fields.length < 2) { line?.remove(); return; }
    if (!line) {
      line = Object.assign(document.createElement('div'), { className: 'fillbar', innerHTML: '<i></i>' });
      line.setAttribute('role', 'progressbar');
      line.setAttribute('aria-label', 'Form filled in');
      panel.prepend(line);
    }
    const pct = Math.round((fields.filter((f) => f.value.trim()).length / fields.length) * 100);
    line.setAttribute('aria-valuenow', String(pct));
    (line.firstElementChild as HTMLElement).style.width = `${pct}%`;
  };
  addEventListener('input', count, true);
  addEventListener('change', count, true);
}

/* ---- elastic overscroll: past the end it gives a little and springs back ---- */
// One bounce of a fixed length for each swipe. A touchpad keeps sending movement long after the fingers lift,
// so nothing here waits for it to stop: it can never be left stretched.
function elastic() {
  let last = 0, way = 0, used = false, sprung = 0;
  let wheel: { target: Element; dir: number; push: number } | null = null;
  // screen scaling leaves the scroll position a fraction short of the end
  const atEnd = (el: Element, dir: number) => (dir < 0 ? el.scrollTop <= 1 : el.scrollTop + el.clientHeight >= el.scrollHeight - 2);
  const spring = (target: Element, dir: number, push: number) => {
    if (calm() || target.closest('select, option, [data-filterpanel], [popover], .datepop')) return;
    let el: Element | null = target;
    let box: Element | null = null;
    for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight + 2) continue;
      const style = getComputedStyle(el);
      if (!/auto|scroll/.test(style.overflowY)) continue;
      if (!atEnd(el, dir)) return; // still scrolling inside
      if (style.overscrollBehaviorY !== 'auto') { box = el; break; }
    }
    // with a pop-up open the page behind never moves
    if (!box && (document.querySelector('[aria-modal=true], .fixed.inset-0') || !atEnd(document.scrollingElement!, dir))) return;
    used = true;
    sprung = performance.now();
    const by = -dir * Math.min(22, 12 + push / 10);
    const moving = box ? [...box.children] : [document.querySelector('main')];
    moving.forEach((x) => x?.animate([{ translate: '0 0', easing: 'ease-out' }, { translate: `0 ${by}px`, offset: 0.35, easing: 'ease-in-out' }, { translate: '0 0' }], { duration: 380 }));
  };
  addEventListener('wheel', (e) => {
    const now = performance.now(), dir = Math.sign(e.deltaY), push = Math.abs(e.deltaY);
    if (e.ctrlKey || !dir || push <= Math.abs(e.deltaX) || !(e.target instanceof Element)) return;
    // a new swipe only after a real pause or the other way; the tail of the last one never counts
    if (now - last > 500 || dir !== way) used = false;
    last = now; way = dir;
    wheel = { target: e.target, dir, push };
    if (!used && now - sprung > 420) spring(e.target, dir, push);
  }, { passive: true });
  // a wheel notch scrolls smoothly, so the end is often reached after the last wheel event
  addEventListener('scroll', (e) => {
    if (!wheel || used || performance.now() - last > 700 || performance.now() - sprung < 420 || !wheel.target.isConnected) return;
    const el = e.target === document ? document.scrollingElement! : (e.target as Element);
    if (atEnd(el, wheel.dir)) spring(wheel.target, wheel.dir, wheel.push);
  }, { capture: true, passive: true });
}

/* ---- drag lifts: cards are picked up and put down somewhere else (on this screen only) ---- */
// React owns the elements, so they are reordered with CSS order and never moved in the page.
const LIFTS = '.cards > .wcard, .areagrid > .areacard, .bubbles > .bubble-pick, .tiles > .tile, .tbl.orderable > .tr:not(.th)';
function lifts() {
  let drag: { el: HTMLElement; x: number; y: number; gx: number; gy: number; moved: boolean; over: Element | null } | null = null;
  addEventListener('pointerdown', (e) => {
    const el = e.pointerType === 'touch' || e.button ? null : hit(e, LIFTS);
    if (!el || hit(e, 'input, select, label, .btn, .fan, .deckgo')) return;
    const r = el.getBoundingClientRect();
    drag = { el, x: e.clientX, y: e.clientY, gx: e.clientX - r.left, gy: e.clientY - r.top, moved: false, over: null };
  });
  addEventListener('dragstart', (e) => { if (drag) e.preventDefault(); });
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { el } = drag;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
      drag.moved = true;
      el.classList.add('lifted');
      document.body.classList.add('dragging');
    }
    el.style.pointerEvents = 'none';
    const other = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(LIFTS) ?? null;
    if (other && other !== el && other !== drag.over && other.parentElement === el.parentElement) {
      const row = ([...el.parentElement!.children] as HTMLElement[]).sort((a, b) => Number(a.style.order) - Number(b.style.order));
      const to = row.indexOf(other);
      const was = new Map(row.map((x) => [x, x.getBoundingClientRect()]));
      row.splice(row.indexOf(el), 1);
      row.splice(to, 0, el);
      row.forEach((x, i) => { x.style.order = String(i); });
      for (const [x, r] of was) {
        const n = x.getBoundingClientRect();
        if (x !== el && !calm() && (r.left !== n.left || r.top !== n.top)) x.animate([{ transform: `translate(${r.left - n.left}px, ${r.top - n.top}px)` }, { transform: 'none' }], { duration: 260, easing: EASE });
      }
    }
    drag.over = other;
    el.style.transform = '';
    const home = el.getBoundingClientRect();
    el.style.transform = `translate(${e.clientX - drag.gx - home.left}px, ${e.clientY - drag.gy - home.top}px) scale(1.04) rotate(1.5deg)`;
  });
  const put = () => {
    const d = drag;
    drag = null;
    if (!d?.moved) return;
    const from = d.el.style.transform;
    d.el.style.transform = d.el.style.pointerEvents = '';
    d.el.classList.remove('lifted');
    d.el.dispatchEvent(new CustomEvent('reordered', { bubbles: true }));
    document.body.classList.remove('dragging');
    if (!calm()) d.el.animate([{ transform: from }, { transform: 'none' }], { duration: 300, easing: EASE });
    // the click that ends a drag must not open the card
    const stop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };
    addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', stop, { capture: true }), 50);
  };
  addEventListener('pointerup', put);
  addEventListener('pointercancel', put);
}

/* ---- floating toolbar: the page's own buttons, once its banner has scrolled away (picked rows have FloatBar) ---- */
function pageBar() {
  let bar: HTMLElement | null = null;
  let sign = '';
  const sync = () => {
    const head = document.querySelector('main .banner, main .t-head');
    const busy = document.querySelector('[role=dialog], #layer, #floatbar:not([data-page])');
    const away = innerWidth >= 768 && !!head && !busy && head.getBoundingClientRect().bottom <= 60;
    const buttons = away ? [...head!.querySelectorAll<HTMLElement>('.btn')].filter((b) => !b.closest('.seg')).slice(0, 3) : [];
    const next = away ? `${location.pathname}|${buttons.map((b) => b.textContent).join('|')}` : '';
    if (next === sign && (!next || bar?.isConnected)) return;
    sign = next;
    if (bar) { bar.remove(); document.documentElement.classList.remove('floating'); }
    bar = null;
    if (!next) return;
    document.documentElement.classList.add('floating');
    bar = Object.assign(document.createElement('div'), { id: 'floatbar', className: 'page' });
    bar.dataset.page = '1';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Page actions');
    const add = (label: string, run: () => void) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn small', textContent: label });
      b.addEventListener('click', run);
      bar!.append(b);
    };
    buttons.forEach((b) => add(b.textContent?.trim() || b.getAttribute('aria-label') || '', () => b.click()));
    add('↑ Top', () => scrollTo({ top: 0, behavior: calm() ? 'instant' : 'smooth' }));
    document.body.append(bar);
  };
  let waiting = false;
  const soon = () => { if (waiting) return; waiting = true; requestAnimationFrame(() => { waiting = false; sync(); }); };
  addEventListener('scroll', soon, { passive: true });
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true });
}

export function initPulse() {
  pageBar();
  lifts();
  progress();
  forms();
  elastic();
  tips();
  holds();
  stacks();
  pointer();
  addEventListener('change', (e) => {
    if ((e.target as Element).matches?.('input[type=checkbox]')) anim(e.target as Element, [{ scale: '1 1' }, { scale: '1.3 .7', offset: .3 }, { scale: '.85 1.18', offset: .6 }, { scale: '1 1' }], 380);
  }, true);
  addEventListener('input', (e) => hit(e, '.find')?.classList.toggle('filled', !!(e.target as HTMLInputElement).value), true);
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; dress(); });
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-pressed', 'aria-current', 'hidden', 'open'] });
  addEventListener('resize', () => {
    document.querySelectorAll<Stacked>('.rowacts.open, .acts.open').forEach((box) => { box.classList.remove('open', 'moving'); box._open = false; box._runs?.forEach((a) => a.cancel()); box._runs = box._moves = null; });
    dress();
  });
  void document.fonts?.ready.then(dress);
}
