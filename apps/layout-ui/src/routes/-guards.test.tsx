import { describe, it, expect } from 'vitest';
import { isRedirect } from '@tanstack/react-router';
import type { AuthRouterContext } from '@/routes/__root';
import type { MeResponse } from '@paper-gen/dto';

import { Route as AdminRoute } from '@/routes/admin';
import { Route as PlannerRoute } from '@/routes/planner/index';
import { Route as EditorRoute } from '@/routes/editor';
import { Route as PrintControlRoute } from '@/routes/print-control';
import { Route as MonitorRoute } from '@/routes/monitor/index';

// ── Fixtures ──────────────────────────────────────────────────────────

const makeUser = (overrides: Partial<MeResponse> = {}): MeResponse => ({
  uid: 'u-1',
  deptUid: 'd-1',
  loginId: 'testuser',
  name: 'Test User',
  email: 'test@example.com',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  companyUid: 'c-1',
  companyName: 'Test Co',
  deptName: 'Test Dept',
  mediaUid: null,
  mediaName: null,
  isAdmin: false,
  isPlanner: false,
  isEditor: false,
  isAd: false,
  isPrintControl: false,
  isUse: true,
  ...overrides,
});

const makeAuthContext = (
  overrides: Partial<AuthRouterContext['auth']> = {},
): AuthRouterContext['auth'] => ({
  user: null,
  isAuthenticated: false,
  isLoading: false,
  login: async () => {},
  logout: async () => {},
  loadUser: async () => {},
  ...overrides,
});

type BeforeLoadFn = (ctx: { context: AuthRouterContext }) => void;

/**
 * Call a route's beforeLoad with only the context field.
 * Cast satisfies TanStack's complex param type — the guard only reads `context.auth`.
 */
const callBeforeLoad = (
  beforeLoadFn: BeforeLoadFn,
  auth: AuthRouterContext['auth'],
): void => {
  beforeLoadFn({ context: { auth } } as Parameters<typeof beforeLoadFn>[0]);
};

/**
 * Assert that calling beforeLoad throws a TanStack Router redirect.
 */
const expectRedirect = (
  beforeLoadFn: BeforeLoadFn,
  auth: AuthRouterContext['auth'],
): void => {
  try {
    callBeforeLoad(beforeLoadFn, auth);
    expect.unreachable('Expected redirect to be thrown');
  } catch (err) {
    expect(isRedirect(err)).toBe(true);
  }
};

/**
 * Assert that calling beforeLoad does NOT throw (access is granted).
 */
const expectNoRedirect = (
  beforeLoadFn: BeforeLoadFn,
  auth: AuthRouterContext['auth'],
): void => {
  callBeforeLoad(beforeLoadFn, auth);
  // If we reach here, no redirect was thrown — access granted
};

// ── Admin route guard ─────────────────────────────────────────────────

describe('Admin route guard', () => {
  const beforeLoad = AdminRoute.options.beforeLoad as BeforeLoadFn;

  it('allows access when user is admin', () => {
    const auth = makeAuthContext({
      user: makeUser({ isAdmin: true }),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('does not redirect when isLoading is true', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
      isLoading: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('redirects to / when user is not admin', () => {
    const auth = makeAuthContext({
      user: makeUser({ isPlanner: true }),
      isAuthenticated: true,
    });
    expectRedirect(beforeLoad, auth);
  });

  it('redirects to / when user is null (unauthenticated)', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
    });
    expectRedirect(beforeLoad, auth);
  });
});

// ── Planner route guard ───────────────────────────────────────────────

describe('Planner route guard', () => {
  const beforeLoad = PlannerRoute.options.beforeLoad as BeforeLoadFn;

  it('allows access when user is planner', () => {
    const auth = makeAuthContext({
      user: makeUser({ isPlanner: true }),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('allows access when user is admin', () => {
    const auth = makeAuthContext({
      user: makeUser({ isAdmin: true }),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('does not redirect when isLoading is true', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
      isLoading: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('redirects to / when user has no access (editor only)', () => {
    const auth = makeAuthContext({
      user: makeUser({ isEditor: true }),
      isAuthenticated: true,
    });
    expectRedirect(beforeLoad, auth);
  });

  it('redirects to / when user is null (unauthenticated)', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
    });
    expectRedirect(beforeLoad, auth);
  });
});

// ── Editor route guard ─────────────────────────────────────────────────

describe('Editor route guard', () => {
  const beforeLoad = EditorRoute.options.beforeLoad as BeforeLoadFn;

  it('allows access when user is editor', () => {
    const auth = makeAuthContext({
      user: makeUser({ isEditor: true }),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('allows access when user is planner', () => {
    const auth = makeAuthContext({
      user: makeUser({ isPlanner: true }),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('allows access when user is admin', () => {
    const auth = makeAuthContext({
      user: makeUser({ isAdmin: true }),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('does not redirect when isLoading is true', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
      isLoading: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('redirects to / when user has no access (ad only)', () => {
    const auth = makeAuthContext({
      user: makeUser({ isAd: true }),
      isAuthenticated: true,
    });
    expectRedirect(beforeLoad, auth);
  });

  it('redirects to / when user is null (unauthenticated)', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
    });
    expectRedirect(beforeLoad, auth);
  });
});

// ── PrintControl route guard ───────────────────────────────────────────

describe('PrintControl route guard', () => {
  const beforeLoad = PrintControlRoute.options.beforeLoad as BeforeLoadFn;

  it('allows access when user is isPrintControl', () => {
    const auth = makeAuthContext({
      user: makeUser({ isPrintControl: true }),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('allows access when user is admin', () => {
    const auth = makeAuthContext({
      user: makeUser({ isAdmin: true }),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('allows access when user has no special roles (open to all authenticated users)', () => {
    const auth = makeAuthContext({
      user: makeUser(),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('does not redirect when isLoading is true', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
      isLoading: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('redirects to / when user is null (unauthenticated)', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
    });
    expectRedirect(beforeLoad, auth);
  });
});

// ── Monitor route guard ────────────────────────────────────────────────

describe('Monitor route guard', () => {
  const beforeLoad = MonitorRoute.options.beforeLoad as BeforeLoadFn;

  it('allows access when user is authenticated with no roles', () => {
    const auth = makeAuthContext({
      user: makeUser(),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('allows access when user is admin', () => {
    const auth = makeAuthContext({
      user: makeUser({ isAdmin: true }),
      isAuthenticated: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('does not redirect when isLoading is true', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
      isLoading: true,
    });
    expectNoRedirect(beforeLoad, auth);
  });

  it('redirects to / when user is null (unauthenticated)', () => {
    const auth = makeAuthContext({
      user: null,
      isAuthenticated: false,
    });
    expectRedirect(beforeLoad, auth);
  });
});