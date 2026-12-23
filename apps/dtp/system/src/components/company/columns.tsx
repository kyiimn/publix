import { formatBytesAsGb } from '@/lib';
import { formatDate } from '@publix/dtp-ui';
import { type ColumnDef } from '@publix/ui';
import { MCP_LIMIT_DISABLED, MCP_LIMIT_UNLIMITED } from '@publix/dto';
import type { SystemCompanyResponse } from '@publix/dtp-dto';
import { DataTableColumnHeader } from '@publix/ui';

const UNLIMITED_USERS = 0;
const UNLIMITED_USER_LABEL = '무제한';
const EMPTY_VALUE = '—';

/**
 * Formats the company MCP limit using the shared sentinel semantics.
 *
 * @param value - Stored `mcpLimit` value (`-1` disabled, `0` unlimited, `>0` capped).
 * @returns Korean display label for the limit.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatMcpLimit(-1); // '사용불가'
 * formatMcpLimit(0);  // '무제한'
 * formatMcpLimit(7);  // '7'
 * ```
 */
export const formatMcpLimit = (value: number): string =>
  value === MCP_LIMIT_DISABLED
    ? '사용불가'
    : value === MCP_LIMIT_UNLIMITED
      ? UNLIMITED_USER_LABEL
      : String(value);

/**
 * Formats a bigint storage limit as GB without converting it to `Number`.
 *
 * @param value - Storage limit in bytes, or `null` when the limit row is absent.
 * @returns `'무제한'` for `0`, a GB string otherwise, or an em dash when absent.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatStorageLimit(10_000_000_000n); // '10GB'
 * formatStorageLimit(0n);              // '무제한'
 * ```
 */
export const formatStorageLimit = (value: bigint | null | undefined): string => {
  if (value === null || value === undefined) return EMPTY_VALUE;
  return value === 0n ? UNLIMITED_USER_LABEL : `${formatBytesAsGb(value)}GB`;
};

/**
 * Formats a title/user count limit where `0` means unlimited.
 *
 * @param value - Stored `maxTitles` or `maxUsers` value.
 * @returns '무제한' for `0`, otherwise the numeric string.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatCountLimit(0);  // '무제한'
 * formatCountLimit(10); // '10'
 * ```
 */
export const formatCountLimit = (value: number): string =>
  value === UNLIMITED_USERS ? UNLIMITED_USER_LABEL : String(value);

export const columns: ColumnDef<SystemCompanyResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="업체명" />,
  },
  {
    id: 'maxTitles',
    header: ({ column }) => <DataTableColumnHeader column={column} title="출판물 한도" />,
    cell: ({ row }) => {
      const limit = row.original.limit;
      return limit === null ? EMPTY_VALUE : formatCountLimit(limit.maxTitles);
    },
    enableSorting: false,
  },
  {
    id: 'maxUsers',
    header: ({ column }) => <DataTableColumnHeader column={column} title="사용자 한도" />,
    cell: ({ row }) => {
      const limit = row.original.limit;
      return limit === null ? EMPTY_VALUE : formatCountLimit(limit.maxUsers);
    },
    enableSorting: false,
  },
  {
    id: 'storageBytes',
    header: ({ column }) => <DataTableColumnHeader column={column} title="저장 용량 한도" />,
    cell: ({ row }) => formatStorageLimit(row.original.limit?.storageBytes),
    enableSorting: false,
  },
  {
    id: 'maxConcurrentOutputs',
    header: ({ column }) => <DataTableColumnHeader column={column} title="동시 출력 한도" />,
    cell: ({ row }) => row.original.limit?.maxConcurrentOutputs ?? EMPTY_VALUE,
    enableSorting: false,
  },
  {
    id: 'mcpLimit',
    header: ({ column }) => <DataTableColumnHeader column={column} title="MCP 제한" />,
    cell: ({ row }) => {
      const limit = row.original.limit;
      return limit === null ? EMPTY_VALUE : formatMcpLimit(limit.mcpLimit);
    },
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="등록일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
];
