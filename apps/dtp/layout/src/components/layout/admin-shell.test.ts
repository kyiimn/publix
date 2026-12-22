import { describe, expect, it, vi } from 'vitest';
import { createAdminNavGroups } from './admin-shell';

describe('admin navigation', () => {
  it('removes title/edition/document/book pages and keeps resource/account pages', () => {
    const groups = createAdminNavGroups(vi.fn());
    const targets = groups.flatMap((group) =>
      group.items
        .map((item) => ('to' in item && typeof item.to === 'string' ? item.to : null))
        .filter((target): target is string => target !== null),
    );

    expect(targets).toContain('/admin/user');
    expect(targets).toContain('/admin/dept');
    expect(targets).toContain('/admin/role-assignment');
    expect(targets).toContain('/admin/font');
    expect(targets).toContain('/admin/color');
    expect(targets).toContain('/admin/output-preset');
    expect(targets).toContain('/admin/output-job');

    expect(targets).not.toContain('/admin/title');
    expect(targets).not.toContain('/admin/edition');
    expect(targets).not.toContain('/admin/document');
    expect(targets).not.toContain('/admin/book');
    expect(targets).not.toContain('/');
  });
});
