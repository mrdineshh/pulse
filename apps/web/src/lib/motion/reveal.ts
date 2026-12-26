// How a finished page arrives: its blocks rise one after another and its bars grow. Numbers turn by themselves (CountUp).
import { calm } from './pulse';

const EASE = 'cubic-bezier(.2,.8,.2,1)';

export function reveal(root: HTMLElement) {
  if (calm()) return;
  let blocks = [...root.children] as HTMLElement[];
  // wrappers with a single child are not blocks
  while (blocks.length === 1 && blocks[0].children.length > 0 && !blocks[0].matches('.card, table, section')) blocks = [...blocks[0].children] as HTMLElement[];
  blocks.forEach((b, i) => b.animate([{ opacity: 0, translate: '0 14px' }, { opacity: 1, translate: '0 0' }], { duration: 420, delay: Math.min(i, 6) * 60, easing: 'cubic-bezier(.25,.46,.45,.94)', fill: 'backwards' }));
  root.querySelectorAll<HTMLElement>('.meter i').forEach((i) => i.animate([{ width: 0 }, { width: i.style.width }], { duration: 600, easing: EASE }));
  root.querySelectorAll<HTMLElement>('.col i, .rhythm i, .bars i').forEach((i) => i.animate([{ height: 0 }, { height: i.style.height }], { duration: 600, easing: EASE }));
}
