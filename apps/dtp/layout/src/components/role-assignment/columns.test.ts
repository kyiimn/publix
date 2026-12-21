import { describe, expect, it } from 'vitest';
import {
  buildRoleAssignmentPayload,
  formatDtpRole,
  formatPermissionEffect,
} from './index';

describe('role-assignment helpers', () => {
  it('maps DTP roles and permission effects to Korean labels', (): void => {
    expect(formatDtpRole('VIEWER')).toBe('조회자');
    expect(formatDtpRole('EDITOR')).toBe('편집자');
    expect(formatDtpRole('REVIEWER')).toBe('검토자');
    expect(formatDtpRole('APPROVER')).toBe('승인자');
    expect(formatDtpRole('OUTPUT')).toBe('출력자');
    expect(formatDtpRole('PLANNER')).toBe('기획자(PLANNER)');
    expect(formatPermissionEffect('ALLOW')).toBe('허용');
    expect(formatPermissionEffect('DENY')).toBe('거부');
  });

  it('builds a user+title payload with the opposite subject/scope set to null', (): void => {
    const payload = buildRoleAssignmentPayload({
      subjectType: 'user',
      userUid: 'user-1',
      deptUid: 'dept-1',
      scopeType: 'title',
      titleUid: 'title-1',
      editionUid: 'edition-1',
      role: 'EDITOR',
      effect: 'ALLOW',
    });
    expect(payload).toEqual({
      userUid: 'user-1',
      deptUid: null,
      titleUid: 'title-1',
      editionUid: null,
      role: 'EDITOR',
      effect: 'ALLOW',
    });
  });

  it('builds a dept+edition payload with DENY effect', (): void => {
    const payload = buildRoleAssignmentPayload({
      subjectType: 'dept',
      userUid: 'user-1',
      deptUid: 'dept-1',
      scopeType: 'edition',
      titleUid: 'title-1',
      editionUid: 'edition-1',
      role: 'OUTPUT',
      effect: 'DENY',
    });
    expect(payload).toEqual({
      userUid: null,
      deptUid: 'dept-1',
      titleUid: null,
      editionUid: 'edition-1',
      role: 'OUTPUT',
      effect: 'DENY',
    });
  });

  it('builds a company-scope payload with both scope fields null', (): void => {
    const payload = buildRoleAssignmentPayload({
      subjectType: 'user',
      userUid: 'user-1',
      deptUid: '',
      scopeType: 'company',
      titleUid: '',
      editionUid: '',
      role: 'PLANNER',
      effect: 'ALLOW',
    });
    expect(payload).toEqual({
      userUid: 'user-1',
      deptUid: null,
      titleUid: null,
      editionUid: null,
      role: 'PLANNER',
      effect: 'ALLOW',
    });
  });
});
