import * as React from 'react';
import type {
  EditionStatus,
  WorkspaceDocumentResponse,
  WorkspaceEditionNode,
} from '@publix/dtp-dto';
import { cn } from '@publix/ui';
import { formatEditionStatus } from '@/components/edition';
import {
  DUE_SOON_DAYS,
  formatAssignee,
  formatDaysLeft,
  getDaysLeft,
} from './workspace-model';

const TONE_CLASS = {
  neutral: 'bg-muted text-muted-foreground',
  info: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  warning: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  success: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  danger: 'bg-destructive/15 text-destructive',
} as const;

type BadgeTone = keyof typeof TONE_CLASS;

const EDITION_STATUS_TONE: Record<EditionStatus, BadgeTone> = {
  DRAFT: 'neutral',
  IN_REVIEW: 'warning',
  APPROVED: 'success',
  PUBLISHED: 'success',
  ARCHIVED: 'neutral',
};

const WorkspaceBadge = ({
  tone,
  children,
}: {
  tone: BadgeTone;
  children: React.ReactNode;
}): React.ReactElement => (
  <span
    className={cn(
      'inline-flex shrink-0 items-center rounded-sm px-1.5 text-xs font-medium whitespace-nowrap',
      TONE_CLASS[tone],
    )}
  >
    {children}
  </span>
);

/** Renders the lifecycle status of an edition. */
export const EditionStatusBadge = ({ status }: { status: EditionStatus }): React.ReactElement => (
  <WorkspaceBadge tone={EDITION_STATUS_TONE[status]}>{formatEditionStatus(status)}</WorkspaceBadge>
);

/** Renders the days left until the due date; closed editions and unset dates show nothing. */
export const DueBadge = ({
  edition: { dueDate, status },
  now,
}: {
  edition: Pick<WorkspaceEditionNode, 'dueDate' | 'status'>;
  now: Date;
}): React.ReactElement | null => {
  if (dueDate === null || status === 'PUBLISHED' || status === 'ARCHIVED') return null;
  const daysLeft = getDaysLeft(dueDate, now);
  const tone = daysLeft < 0 ? 'danger' : daysLeft <= DUE_SOON_DAYS ? 'warning' : 'neutral';
  return <WorkspaceBadge tone={tone}>{formatDaysLeft(daysLeft)}</WorkspaceBadge>;
};

/** Renders whether a document is being edited right now, and by whom. */
export const EditingBadge = ({
  document,
}: {
  document: Pick<WorkspaceDocumentResponse, 'isLock' | 'lockUserName'>;
}): React.ReactElement =>
  document.isLock ? (
    <span className="inline-flex items-center gap-1.5">
      <WorkspaceBadge tone="info">편집 중</WorkspaceBadge>
      {document.lockUserName ?? '알 수 없음'}
    </span>
  ) : (
    <WorkspaceBadge tone="neutral">대기</WorkspaceBadge>
  );

/** Renders the assignee name, or a warning badge when nobody is assigned. */
export const AssigneeLabel = ({
  document,
}: {
  document: Pick<WorkspaceDocumentResponse, 'assignedUserUid' | 'assignedUserName'>;
}): React.ReactElement =>
  document.assignedUserUid === null ? (
    <WorkspaceBadge tone="warning">{formatAssignee(document)}</WorkspaceBadge>
  ) : (
    <>{formatAssignee(document)}</>
  );
