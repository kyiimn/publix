import * as React from 'react';
import { useRouterState } from '@tanstack/react-router';
import { Building2, Users, Landmark, Newspaper, FileText, Printer } from 'lucide-react';
import {
  AppShell as SharedAppShell,
  useRouteSearchMemory,
  type AppShellLinkProps,
  type NavGroup,
} from '@publix/ui';

type SystemNavItem = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  to: '/company' | '/user' | '/dept' | '/media' | '/printer-driver' | '/';
  requiresCompanyUid: boolean;
};

const COMPANY_ITEMS: readonly SystemNavItem[] = [
  { label: '업체', icon: Building2, to: '/company', requiresCompanyUid: false },
];

const ACCOUNT_ITEMS: readonly SystemNavItem[] = [
  { label: '사용자', icon: Users, to: '/user', requiresCompanyUid: true },
  { label: '부서', icon: Landmark, to: '/dept', requiresCompanyUid: true },
  { label: '매체', icon: Newspaper, to: '/media', requiresCompanyUid: true },
];

const SYSTEM_ITEMS: readonly SystemNavItem[] = [
  { label: '프린터드라이버', icon: Printer, to: '/printer-driver', requiresCompanyUid: false },
  { label: '로그', icon: FileText, to: '/', requiresCompanyUid: false },
];

interface AppShellProps {
  children: React.ReactNode;
}

/**
 * cts/system application shell — the shared `@publix/ui` AppShell configured with
 * the system admin nav groups and `companyUid` injection into company-scoped links.
 *
 * @param props - `children` rendered in the content inset.
 * @returns The shared shell element with cts/system navigation.
 * @throws {Error} When rendered without a `RouteSearchMemoryProvider` ancestor.
 */
export function AppShell({ children }: AppShellProps): React.ReactElement {
  const companyUid = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>).companyUid as string | undefined,
  }) ?? '';
  const { getSearch } = useRouteSearchMemory();

  const linkProps = (to: string): AppShellLinkProps => {
    const saved = getSearch(to);
    const item = [...COMPANY_ITEMS, ...ACCOUNT_ITEMS, ...SYSTEM_ITEMS].find((it) => it.to === to);
    if (item?.requiresCompanyUid && companyUid) {
      return { to, search: { ...(saved ?? {}), companyUid } };
    }
    return saved ? { to, search: saved } : { to };
  };

  const groups: readonly NavGroup[] = [
    { items: COMPANY_ITEMS },
    { label: '계정', items: ACCOUNT_ITEMS },
    { label: '시스템', items: SYSTEM_ITEMS },
  ];

  return (
    <SharedAppShell roleLabel="System" groups={groups} linkProps={linkProps}>
      {children}
    </SharedAppShell>
  );
}
