import * as React from 'react';
import { useRouterState } from '@tanstack/react-router';
import { Building2, Users, Landmark } from 'lucide-react';
import {
  AppShell as SharedAppShell,
  useRouteSearchMemory,
  type AppShellLinkProps,
  type NavGroup,
} from '@publix/ui';

type SystemNavItem = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  to: '/company' | '/user' | '/dept' | '/';
  requiresCompanyUid: boolean;
};

const COMPANY_ITEMS: readonly SystemNavItem[] = [
  { label: '업체', icon: Building2, to: '/company', requiresCompanyUid: false },
];

const ACCOUNT_ITEMS: readonly SystemNavItem[] = [
  { label: '사용자', icon: Users, to: '/user', requiresCompanyUid: true },
  { label: '부서', icon: Landmark, to: '/dept', requiresCompanyUid: true },
];

const ALL_ITEMS: readonly SystemNavItem[] = [...COMPANY_ITEMS, ...ACCOUNT_ITEMS];

interface AppShellProps {
  children: React.ReactNode;
}

/**
 * dtp/system application shell — the shared `@publix/ui` AppShell configured with
 * the DTP system admin nav groups and `companyUid` injection into company-scoped links.
 *
 * @param props - `children` rendered in the content inset.
 * @returns The shared shell element with dtp/system navigation.
 * @throws {Error} When rendered without a `RouteSearchMemoryProvider` ancestor.
 *
 * @example
 * ```tsx
 * <AppShell><Outlet /></AppShell>
 * ```
 */
export function AppShell({ children }: AppShellProps): React.ReactElement {
  const companyUid = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>).companyUid as string | undefined,
  }) ?? '';
  const { getSearch } = useRouteSearchMemory();

  /**
   * Builds link props for one nav item, preserving saved search and injecting
   * the current `companyUid` for company-scoped pages.
   *
   * @param to - Destination route path.
   * @returns TanStack Router link props.
   * @throws This function does not throw.
   */
  const linkProps = (to: string): AppShellLinkProps => {
    const saved = getSearch(to);
    const item = ALL_ITEMS.find((it) => it.to === to);
    if (item?.requiresCompanyUid && companyUid) {
      return { to, search: { ...(saved ?? {}), companyUid } };
    }
    return saved ? { to, search: saved } : { to };
  };

  const groups: readonly NavGroup[] = [
    { items: COMPANY_ITEMS },
    { label: '계정', items: ACCOUNT_ITEMS },
  ];

  return (
    <SharedAppShell roleLabel="System" groups={groups} linkProps={linkProps}>
      {children}
    </SharedAppShell>
  );
}
