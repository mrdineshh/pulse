/**
 * What changed, in plain words, for the "What's new" window. Newest release first. Use it ONLY for a big change (how scoring works, how tasks
 * work, or a major redesign): add an entry with a later id and everyone who has not seen it gets the window once. Small changes go only
 * into the feature guide (features.content.ts). While this list is empty the window shows just the guide and never opens by itself.
 */
export interface WhatsNewItem {
  title: string;
  text: string;
  /** Only managers and above see items marked 'managers'. */
  audience: 'all' | 'managers';
}
export interface WhatsNewRelease {
  /** Sorts oldest to newest, as text. */
  id: string;
  date: string;
  title: string;
  items: WhatsNewItem[];
}

export const WHATS_NEW: WhatsNewRelease[] = [];
