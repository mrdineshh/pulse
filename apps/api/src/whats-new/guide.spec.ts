import { WHATS_NEW } from './whats-new.content';
import { FEATURE_GUIDE } from './features.content';

describe('What is new and the feature guide', () => {
  it('has releases with unique ids, newest first, each with something to say', () => {
    const ids = WHATS_NEW.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort().reverse()).toEqual(ids);
    for (const r of WHATS_NEW) expect(r.items.length).toBeGreaterThan(0);
  });
  it('lists every area of the app in simple words', () => {
    const titles = FEATURE_GUIDE.map((g) => g.title);
    for (const t of ['Tasks', 'Views', 'Calls', 'Marks and the scorecard', 'Notifications and reminders', 'Reports', 'People and access', 'Admin']) expect(titles).toContain(t);
    for (const g of FEATURE_GUIDE) for (const i of g.items) { expect(i.title.length).toBeGreaterThan(2); expect(i.text.length).toBeGreaterThan(20); }
  });
});
