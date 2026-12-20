import * as React from 'react';
import {
  ArrowLeft,
  BookCopy,
  BookMarked,
  BookOpen,
  FileOutput,
  FileText,
  Landmark,
  ListChecks,
  Palette,
  Ruler,
  ShieldCheck,
  Type,
  Users,
} from 'lucide-react';
import {
  useRouteSearchMemory,
  type AppShellLinkProps,
  type NavGroup,
  type NavItem,
} from '@publix/ui';
import { AppShell } from '@/components/layout/app-shell';
import { UnitDialog } from '@/components/unit';

type AdminShellProps = {
  children: React.ReactNode;
};

/**
 * DTP layout admin shell — the app `AppShell` wrapper configured with the
 * company self-service nav groups. Mounts the company unit dialog as a nav action.
 *
 * @param props - Shell props.
 * @param props.children - Content rendered in the shell inset.
 * @returns The admin shell element with navigation and the unit dialog.
 * @throws {Error} When rendered without a `RouteSearchMemoryProvider` ancestor.
 *
 * @example
 * ```tsx
 * <AdminShell><Outlet /></AdminShell>
 * ```
 */
export const AdminShell = ({ children }: AdminShellProps): React.ReactElement => {
  const [unitDialogOpen, setUnitDialogOpen] = React.useState(false);
  const { getSearch } = useRouteSearchMemory();

  const linkProps = (to: string): AppShellLinkProps => {
    const saved = getSearch(to);
    return saved ? { to, search: saved } : { to };
  };

  const groups: readonly NavGroup[] = [
    {
      label: '계정',
      items: [
        { label: '사용자', icon: Users, to: '/admin/user' } satisfies NavItem,
        { label: '부서', icon: Landmark, to: '/admin/dept' } satisfies NavItem,
        { label: '역할 부여', icon: ShieldCheck, to: '/admin/role-assignment' } satisfies NavItem,
      ],
    },
    {
      label: '게재',
      items: [
        { label: '출판물', icon: BookOpen, to: '/admin/title' } satisfies NavItem,
        { label: '발행 단위', icon: BookCopy, to: '/admin/edition' } satisfies NavItem,
        { label: '문서', icon: FileText, to: '/admin/document' } satisfies NavItem,
        { label: '북', icon: BookMarked, to: '/admin/book' } satisfies NavItem,
      ],
    },
    {
      label: '조판',
      items: [
        { label: '글꼴', icon: Type, to: '/admin/font' } satisfies NavItem,
        { label: '색상', icon: Palette, to: '/admin/color' } satisfies NavItem,
        {
          label: '단위',
          icon: Ruler,
          onClick: (): void => {
            setUnitDialogOpen(true);
          },
        } satisfies NavItem,
      ],
    },
    {
      label: '송출',
      items: [
        { label: '출력 프리셋', icon: FileOutput, to: '/admin/output-preset' } satisfies NavItem,
        { label: '출력 작업', icon: ListChecks, to: '/admin/output-job' } satisfies NavItem,
      ],
    },
    {
      label: '편집기',
      items: [{ label: '출판물 목록', icon: ArrowLeft, to: '/' } satisfies NavItem],
    },
  ];

  return (
    <>
      <AppShell roleLabel="관리" groups={groups} linkProps={linkProps}>
        {children}
      </AppShell>
      <UnitDialog open={unitDialogOpen} onOpenChange={setUnitDialogOpen} />
    </>
  );
};
