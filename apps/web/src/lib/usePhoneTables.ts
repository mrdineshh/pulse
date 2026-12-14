import { useEffect } from 'react';

/**
 * On a phone every data table is drawn as a list of cards (styles/mobile.css, ".phone-cards"): the first labelled cell becomes the card title and
 * the other cells follow side by side, each as "heading value". CSS cannot read a heading into a cell, so this copies each column heading onto the
 * cells below it (data-label). It runs for every table in the page, now and later, so a new table needs nothing from its author.
 *
 * Keep a table as a real table (a calendar or matrix where the grid itself is the point): put data-table="keep" on it or on a box around it.
 */
function stamp(root: ParentNode) {
  root.querySelectorAll<HTMLTableElement>('main table').forEach((table) => {
    if (table.closest('[data-table="keep"]')) return;
    const headRow = table.querySelector<HTMLTableRowElement>('thead tr:last-child');
    if (!headRow) return;
    const labels: string[] = [];
    Array.from(headRow.cells).forEach((th) => {
      const text = (th.textContent ?? '').replace(/\s+/g, ' ').trim();
      for (let i = 0; i < (th.colSpan || 1); i++) labels.push(i === 0 ? text : '');
      const sortable = th.classList.contains('cursor-pointer') || !!th.querySelector('button, [role="button"]');
      th.toggleAttribute('data-sortable', sortable && !!text);
    });
    table.classList.add('phone-cards');
    table.querySelectorAll<HTMLTableRowElement>(':scope > tbody > tr, :scope > tfoot > tr').forEach((tr) => {
      let col = 0;
      let primarySet = false;
      if (table.classList.contains('m-fold')) {
        tr.tabIndex = 0;
        tr.setAttribute('aria-expanded', String(tr.hasAttribute('data-open')));
      }
      Array.from(tr.cells).forEach((cell) => {
        const span = cell.colSpan || 1;
        const label = span > 1 ? '' : labels[col] ?? '';
        if (cell.getAttribute('data-label') !== label) cell.setAttribute('data-label', label);
        const primary = !primarySet && span === 1 && label !== '';
        if (primary) primarySet = true;
        cell.toggleAttribute('data-primary', primary);
        col += span;
      });
    });
  });
}

/**
 * A table with class "m-fold" (and any box with data-fold) shows only its title on a phone; tapping it opens the rest.
 * Taps on the controls inside are theirs alone.
 */
const FOLD = 'table.m-fold > tbody > tr, [data-fold]';
const CONTROLS = 'button, a, input, select, textarea, label, [role="combobox"], [role="switch"]';
function unfold(e: Event) {
  const target = e.target as HTMLElement;
  if (e instanceof KeyboardEvent && (!target.matches(FOLD) || (e.key !== 'Enter' && e.key !== ' '))) return;
  const row = target.closest(FOLD);
  if (!row || target.closest(CONTROLS)) return;
  e.preventDefault();
  row.setAttribute('aria-expanded', String(row.toggleAttribute('data-open')));
}

export function usePhoneTables(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    const run = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => stamp(document));
    };
    run();
    document.addEventListener('click', unfold);
    document.addEventListener('keydown', unfold);
    // only changes to the page's content matter; the attributes set above are not watched, so it cannot loop
    const observer = new MutationObserver(run);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('click', unfold);
      document.removeEventListener('keydown', unfold);
    };
  }, [enabled]);
}
