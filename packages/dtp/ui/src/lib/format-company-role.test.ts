import { describe, expect, it } from 'vitest';
import { formatCompanyRole } from './format-company-role';

describe('formatCompanyRole', () => {
  it('maps every company role to its Korean label', (): void => {
    expect(formatCompanyRole('ADMIN')).toBe('관리자');
    expect(formatCompanyRole('OPERATOR')).toBe('운영자');
    expect(formatCompanyRole('MEMBER')).toBe('멤버');
  });
});
