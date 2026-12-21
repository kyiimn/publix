import type {
  DtpRole,
  PermissionEffect,
  RoleAssignmentResponse,
} from '@publix/dtp-dto';
import { DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

const EMPTY_VALUE = '—';

const DTP_ROLE_LABELS: Record<DtpRole, string> = {
  VIEWER: '조회자',
  EDITOR: '편집자',
  REVIEWER: '검토자',
  APPROVER: '승인자',
  OUTPUT: '출력자',
  PLANNER: '기획자(PLANNER)',
};

const EFFECT_LABELS: Record<PermissionEffect, string> = {
  ALLOW: '허용',
  DENY: '거부',
};

/**
 * Formats a DTP content role as its Korean display label.
 *
 * @param role - Content role value.
 * @returns Korean label for the role.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatDtpRole('EDITOR'); // '편집자'
 * ```
 */
export const formatDtpRole = (role: DtpRole): string => DTP_ROLE_LABELS[role];

/**
 * Formats a permission effect as its Korean display label.
 *
 * @param effect - Permission effect value.
 * @returns Korean label for the effect.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatPermissionEffect('DENY'); // '거부'
 * ```
 */
export const formatPermissionEffect = (effect: PermissionEffect): string =>
  EFFECT_LABELS[effect];

export type RoleAssignmentLookups = {
  userLabel: (uid: string) => string | undefined;
  deptLabel: (uid: string) => string | undefined;
  titleLabel: (uid: string) => string | undefined;
  editionLabel: (uid: string) => string | undefined;
};

/**
 * Builds column definitions for the role assignment data table.
 *
 * @param lookups - Name lookup helpers for subject and scope UIDs.
 * @returns Column definitions for role assignments.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createColumns({
 *   userLabel: (uid) => users.find((u) => u.uid === uid)?.name,
 *   deptLabel: (uid) => depts.find((d) => d.uid === uid)?.name,
 *   titleLabel: (uid) => titles.find((t) => t.uid === uid)?.name,
 *   editionLabel: (uid) => editions.find((e) => e.uid === uid)?.name,
 * });
 * ```
 */
export const createColumns = (lookups: RoleAssignmentLookups): ColumnDef<RoleAssignmentResponse>[] => [
  {
    id: 'subject',
    header: ({ column }) => <DataTableColumnHeader column={column} title="주체" />,
    cell: ({ row }) => {
      const { userUid, deptUid } = row.original;
      if (userUid !== null) return lookups.userLabel(userUid) ?? userUid;
      if (deptUid !== null) return `부서: ${lookups.deptLabel(deptUid) ?? deptUid}`;
      return EMPTY_VALUE;
    },
    enableSorting: false,
  },
  {
    id: 'scope',
    header: ({ column }) => <DataTableColumnHeader column={column} title="범위" />,
    cell: ({ row }) => {
      const { titleUid, editionUid } = row.original;
      if (titleUid !== null) return `출판물: ${lookups.titleLabel(titleUid) ?? titleUid}`;
      if (editionUid !== null) return `발행 단위: ${lookups.editionLabel(editionUid) ?? editionUid}`;
      return '회사 전체';
    },
    enableSorting: false,
  },
  {
    accessorKey: 'role',
    header: ({ column }) => <DataTableColumnHeader column={column} title="역할" />,
    cell: ({ row }) => formatDtpRole(row.original.role),
    enableSorting: false,
  },
  {
    accessorKey: 'effect',
    header: ({ column }) => <DataTableColumnHeader column={column} title="효과" />,
    cell: ({ row }) => formatPermissionEffect(row.original.effect),
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
    enableSorting: false,
  },
];
