import type {
  OutputJobResponse,
  OutputJobStatus,
  OutputJobTargetType,
} from '@publix/dtp-dto';
import { Button, DataTableColumnHeader, type ColumnDef } from '@publix/ui';
import { formatDate } from '@/lib/format-date';

const EMPTY_VALUE = '—';

const STATUS_LABELS: Record<OutputJobStatus, string> = {
  QUEUED: '대기',
  RUNNING: '실행 중',
  COMPLETED: '완료',
  FAILED: '실패',
  CANCELLED: '취소됨',
};

const TARGET_LABELS: Record<OutputJobTargetType, string> = {
  BOOK: '북',
  DOCUMENT: '문서',
  BOOK_PACKAGE: '북 패키지',
};

const KIB = 1024n;
const MIB = KIB * 1024n;
const GIB = MIB * 1024n;

const formatTenths = (value: bigint, unit: bigint): string => {
  const tenths = (value * 10n + unit / 2n) / unit;
  return `${(tenths / 10n).toString()}.${(tenths % 10n).toString()}`;
};

/**
 * Formats a bigint byte count without casting it to `Number`.
 *
 * @param bytes - Byte count, or null when not available.
 * @returns Human-readable size string, or an em dash when null.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatBigintBytes(1536n); // '1.5 KB'
 * ```
 */
export const formatBigintBytes = (bytes: bigint | null): string => {
  if (bytes === null) return EMPTY_VALUE;
  if (bytes < KIB) return `${bytes.toString()} B`;
  if (bytes < MIB) return `${formatTenths(bytes, KIB)} KB`;
  if (bytes < GIB) return `${formatTenths(bytes, MIB)} MB`;
  return `${formatTenths(bytes, GIB)} GB`;
};

/**
 * Formats an output job status as its Korean display label.
 *
 * @param status - Output job status value.
 * @returns Korean label for the status.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatOutputJobStatus('RUNNING'); // '실행 중'
 * ```
 */
export const formatOutputJobStatus = (status: OutputJobStatus): string => STATUS_LABELS[status];

/**
 * Formats an output job target type as its Korean display label.
 *
 * @param targetType - Output job target type value.
 * @returns Korean label for the target type.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatOutputJobTarget('BOOK'); // '북'
 * ```
 */
export const formatOutputJobTarget = (targetType: OutputJobTargetType): string =>
  TARGET_LABELS[targetType];

export type OutputJobActionHandlers = {
  onCancel: (job: OutputJobResponse) => void;
  onDownload: (job: OutputJobResponse) => void;
};

/**
 * Returns whether an output job can be cancelled.
 *
 * @param job - Output job row.
 * @returns True when the job is queued or running.
 * @throws This function does not throw.
 */
export const isOutputJobCancelable = (job: OutputJobResponse): boolean =>
  job.status === 'QUEUED' || job.status === 'RUNNING';

/**
 * Returns whether an output job has a downloadable PDF.
 *
 * @param job - Output job row.
 * @returns True when the job completed and has a stored PDF.
 * @throws This function does not throw.
 */
export const isOutputJobDownloadable = (job: OutputJobResponse): boolean =>
  job.status === 'COMPLETED' && job.pdfStorageUid !== null;

/**
 * Builds column definitions for the output job monitor table.
 *
 * @param handlers - Row action callbacks for cancel and download.
 * @returns Column definitions for output jobs.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const columns = createColumns({ onCancel: cancelJob, onDownload: downloadJob });
 * ```
 */
export const createColumns = (handlers: OutputJobActionHandlers): ColumnDef<OutputJobResponse>[] => [
  {
    accessorKey: 'status',
    header: ({ column }) => <DataTableColumnHeader column={column} title="상태" />,
    cell: ({ row }) => formatOutputJobStatus(row.original.status),
    enableSorting: false,
  },
  {
    accessorKey: 'targetType',
    header: ({ column }) => <DataTableColumnHeader column={column} title="대상" />,
    cell: ({ row }) => formatOutputJobTarget(row.original.targetType),
    enableSorting: false,
  },
  {
    accessorKey: 'progress',
    header: ({ column }) => <DataTableColumnHeader column={column} title="진행률" />,
    cell: ({ row }) => `${row.original.progress}%`,
    enableSorting: false,
  },
  {
    accessorKey: 'totalPdfPages',
    header: ({ column }) => <DataTableColumnHeader column={column} title="페이지" />,
    cell: ({ row }) =>
      row.original.totalPdfPages !== null ? String(row.original.totalPdfPages) : EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'bytes',
    header: ({ column }) => <DataTableColumnHeader column={column} title="크기" />,
    cell: ({ row }) => formatBigintBytes(row.original.bytes),
    enableSorting: false,
  },
  {
    accessorKey: 'createdAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="생성일" />,
    cell: ({ row }) => formatDate(row.original.createdAt),
    enableSorting: false,
  },
  {
    accessorKey: 'finishedAt',
    header: ({ column }) => <DataTableColumnHeader column={column} title="완료일" />,
    cell: ({ row }) =>
      row.original.finishedAt !== null ? formatDate(row.original.finishedAt) : EMPTY_VALUE,
    enableSorting: false,
  },
  {
    accessorKey: 'errorMessage',
    header: ({ column }) => <DataTableColumnHeader column={column} title="오류" />,
    cell: ({ row }) => row.original.errorMessage ?? EMPTY_VALUE,
    enableSorting: false,
  },
  {
    id: 'actions',
    header: ({ column }) => <DataTableColumnHeader column={column} title="작업" />,
    cell: ({ row }) => {
      const job = row.original;
      const cancelable = isOutputJobCancelable(job);
      const downloadable = isOutputJobDownloadable(job);
      return (
        <div className="flex items-center gap-1">
          {cancelable && (
            <Button
              size="sm"
              variant="outline"
              onClick={(event) => {
                event.stopPropagation();
                handlers.onCancel(job);
              }}
            >
              취소
            </Button>
          )}
          {downloadable && (
            <Button
              size="sm"
              variant="outline"
              onClick={(event) => {
                event.stopPropagation();
                handlers.onDownload(job);
              }}
            >
              다운로드
            </Button>
          )}
        </div>
      );
    },
    enableSorting: false,
  },
];
