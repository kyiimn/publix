import { type ColumnDef } from '@tanstack/react-table';
import { MCP_LIMIT_DISABLED, MCP_LIMIT_UNLIMITED } from '@publix/dto';
import type { CompanyResponse } from '@publix/cts-dto';
import { DataTableColumnHeader } from '@publix/ui';

export const formatMcpLimit = (value: number): string =>
  value === MCP_LIMIT_DISABLED ? '사용불가' : value === MCP_LIMIT_UNLIMITED ? '무제한' : String(value);

export const columns: ColumnDef<CompanyResponse>[] = [
  {
    accessorKey: 'name',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="업체명" />
    ),
  },
  {
    accessorKey: 'userLimit',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="사용자 제한" />
    ),
    cell: ({ row }) => {
      const value = row.original.userLimit;
      return value === 0 ? '무제한' : String(value);
    },
  },
  {
    accessorKey: 'mediaLimit',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="매체 제한" />
    ),
    cell: ({ row }) => {
      const value = row.original.mediaLimit;
      return value === 0 ? '무제한' : String(value);
    },
  },
  {
    accessorKey: 'pageLimit',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="페이지 제한" />
    ),
    cell: ({ row }) => {
      const value = row.original.pageLimit;
      return value === 0 ? '무제한' : String(value);
    },
  },
  {
    accessorKey: 'retentionDays',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="보관일수" />
    ),
    cell: ({ row }) => {
      const value = row.original.retentionDays;
      return value === 0 ? '무제한' : `${value}일`;
    },
  },
  {
    accessorKey: 'storageLimit',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="용량 제한" />
    ),
    cell: ({ row }) => {
      const value = row.original.storageLimit;
      return value === 0 ? '무제한' : `${value}GB`;
    },
  },
  {
    accessorKey: 'mcpLimit',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="MCP 제한" />
    ),
    cell: ({ row }) => formatMcpLimit(row.original.mcpLimit),
  },
  {
    accessorKey: 'isUse',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="사용 여부" />
    ),
    cell: ({ row }) => (row.getValue('isUse') ? '활성' : '비활성'),
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="등록일" />
    ),
    cell: ({ row }) => {
      const date = new Date(row.getValue('createdAt'));
      return date.toLocaleDateString('ko-KR');
    },
  },
];