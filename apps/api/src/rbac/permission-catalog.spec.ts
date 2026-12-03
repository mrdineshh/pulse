import { PERMISSION_GROUPS, PERMISSION_INFO, SYSTEM_ROLE_NAMES, permissionKeys } from '@taskapp/shared-types';

describe('the permission catalog', () => {
  it('describes every permission in plain words and puts it in a known group', () => {
    const groups = new Set(PERMISSION_GROUPS.map((g) => g.key));
    for (const key of permissionKeys) {
      const info = PERMISSION_INFO[key];
      expect(info).toBeDefined();
      expect(info.label.length).toBeGreaterThan(3);
      expect(info.description.length).toBeGreaterThan(10);
      expect(info.description).not.toBe(key);
      expect(groups.has(info.group)).toBe(true);
    }
  });

  it('only hands new permissions to roles that exist', () => {
    for (const key of permissionKeys) for (const role of PERMISSION_INFO[key].roles) expect(SYSTEM_ROLE_NAMES as readonly string[]).toContain(role);
  });

  it('keeps the powerful permissions away from employees by default', () => {
    for (const key of ['audit.view', 'announcement.send', 'bug_report.manage', 'role.manage', 'scorecard.manage', 'task.review', 'monitor.team'] as const) {
      expect(PERMISSION_INFO[key].roles).not.toContain('Employee');
    }
  });

  it('has no duplicate keys', () => {
    expect(new Set(permissionKeys).size).toBe(permissionKeys.length);
  });
});
