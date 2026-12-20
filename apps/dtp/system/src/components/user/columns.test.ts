import { describe, expect, it } from 'vitest';
import { formatCompanyRole } from './columns';

describe('formatCompanyRole', () => {
  it('maps every company role to its Korean label', (): void => {
    expect(formatCompanyRole('OWNER')).toBe('소유자');
    expect(formatCompanyRole('ADMIN')).toBe('관리자');
    expect(formatCompanyRole('MEMBER')).toBe('멤버');
  });
});
