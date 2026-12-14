import * as React from "react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
} from "@publix/ui";
import type { LayoutOp, ProposalMessage, LayoutSessionScope } from "@publix/dto";
import { LayoutOpSchema, layoutOpTargetIds } from "@publix/dto";
import type { AttachApprovalRequest } from "../../lib/layout-session-client";

type ScopeKind = LayoutSessionScope["kind"];

const SCOPE_KIND_LABELS: Record<ScopeKind, string> = {
  document: "지면 전체",
  pages: "페이지 선택",
  frames: "프레임 선택",
};

type ScopePickerProps = {
  kind: ScopeKind;
  onKindChange: (kind: ScopeKind) => void;
  pageIds: string[];
  frameIds: string[];
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
};

/**
 * Scope selector for a pairing approval.
 *
 * @param props - Current kind, candidate ids, and selection handlers.
 * @returns The scope picker UI.
 */
const ScopePicker = ({
  kind,
  onKindChange,
  pageIds,
  frameIds,
  selected,
  onToggle,
}: ScopePickerProps): React.ReactElement => {
  const ids = kind === "pages" ? pageIds : kind === "frames" ? frameIds : [];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-1.5">
        {(Object.keys(SCOPE_KIND_LABELS) as ScopeKind[]).map((candidate) => (
          <Button
            key={candidate}
            type="button"
            size="sm"
            variant={candidate === kind ? "default" : "outline"}
            onClick={(): void => onKindChange(candidate)}
          >
            {SCOPE_KIND_LABELS[candidate]}
          </Button>
        ))}
      </div>
      {kind !== "document" && (
        <div className="max-h-32 overflow-auto rounded-none border p-2">
          {ids.length === 0 ? (
            <p className="text-xs text-muted-foreground">선택할 항목이 없습니다.</p>
          ) : (
            ids.map((id) => (
              <Label key={id} className="flex items-center gap-2 py-0.5 text-xs">
                <Checkbox
                  checked={selected.has(id)}
                  onCheckedChange={(): void => onToggle(id)}
                />
                <span className="truncate">{id}</span>
              </Label>
            ))
          )}
        </div>
      )}
    </div>
  );
};

type OpSummaryListProps = {
  ops: unknown[];
};

/**
 * Compact per-op summary for destructive-approval proposals so the human can
 * see exactly which elements an op targets before approving.
 *
 * @param props - Raw ops from the proposal.
 * @returns The op summary list.
 */
const OpSummaryList = ({ ops }: OpSummaryListProps): React.ReactElement => (
  <div className="max-h-32 overflow-auto rounded-none border p-2">
    {ops.length === 0 ? (
      <p className="text-xs text-muted-foreground">작업이 없습니다.</p>
    ) : (
      ops.map((entry, index) => {
        const parsed = LayoutOpSchema.safeParse(entry);
        if (!parsed.success) {
          return (
            <p key={index} className="py-0.5 text-xs">
              (알 수 없는 op)
            </p>
          );
        }
        const op: LayoutOp = parsed.data;
        const ids = layoutOpTargetIds(op);
        return (
          <div key={index} className="flex items-baseline gap-2 py-0.5 text-xs">
            <span className="font-medium">{op.op}</span>
            <span className="truncate text-muted-foreground">{ids.join(", ")}</span>
          </div>
        );
      })
    )}
  </div>
);

type AttachApprovalDialogProps = {
  request: AttachApprovalRequest;
  pageIds: string[];
  frameIds: string[];
  onApprove: (scope: LayoutSessionScope) => void;
  onReject: () => void;
};

/**
 * Pairing approval popup shown when an agent asks to attach to the open layout.
 *
 * @param props - Pending request, candidate ids, and decision handlers.
 * @returns The approval dialog.
 */
const AttachApprovalDialog = ({
  request,
  pageIds,
  frameIds,
  onApprove,
  onReject,
}: AttachApprovalDialogProps): React.ReactElement => {
  const [kind, setKind] = React.useState<ScopeKind>("document");
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());

  const toggle = (id: string): void => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const approve = (): void => {
    if (kind === "document") {
      onApprove({ kind });
      return;
    }
    const ids = [...selected];
    if (ids.length === 0) return;
    onApprove(kind === "pages" ? { kind, pageIds: ids } : { kind, frameIds: ids });
  };

  return (
    <Dialog
      open
      onOpenChange={(open): void => {
        if (!open) onReject();
      }}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>AI 에이전트 접근 요청</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-foreground">{request.name}</span>
            <span className="ml-1">({request.agentKey})</span>
            <span className="ml-1">가 지면 편집에 접근하려고 합니다.</span>
          </DialogDescription>
        </DialogHeader>
        <ScopePicker
          kind={kind}
          onKindChange={setKind}
          pageIds={pageIds}
          frameIds={frameIds}
          selected={selected}
          onToggle={toggle}
        />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onReject}>
            거절
          </Button>
          <Button
            type="button"
            onClick={approve}
            disabled={kind !== "document" && selected.size === 0}
          >
            승인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

type ProposalApprovalDialogProps = {
  proposal: ProposalMessage;
  onDecision: (approved: boolean) => void;
};

/**
 * Destructive-operation approval popup.
 *
 * @param props - Pending proposal and the decision handler.
 * @returns The approval dialog.
 */
const ProposalApprovalDialog = ({
  proposal,
  onDecision,
}: ProposalApprovalDialogProps): React.ReactElement => {
  return (
    <Dialog
      open
      onOpenChange={(open): void => {
        if (!open) onDecision(false);
      }}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>파괴 작업 승인</DialogTitle>
          <DialogDescription>{proposal.intent}</DialogDescription>
        </DialogHeader>
        <OpSummaryList ops={proposal.ops} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={(): void => onDecision(false)}>
            거절
          </Button>
          <Button type="button" onClick={(): void => onDecision(true)}>
            승인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type AgentApprovalDialogsProps = {
  attachRequest: AttachApprovalRequest | null;
  onApproveAttach: (scope: LayoutSessionScope) => void;
  onRejectAttach: () => void;
  proposal: ProposalMessage | null;
  onProposalDecision: (approved: boolean) => void;
  pageIds: string[];
  frameIds: string[];
};

/**
 * Renders the pairing and destructive-operation approval popups.
 *
 * @param props - Pending requests, candidate ids, and decision handlers.
 * @returns The active dialog(s); nothing when there is no pending approval.
 *
 * @example
 * ```tsx
 * <AgentApprovalDialogs
 *   attachRequest={attachRequest}
 *   onApproveAttach={approve}
 *   onRejectAttach={reject}
 *   proposal={proposal}
 *   onProposalDecision={decide}
 *   pageIds={pageIds}
 *   frameIds={frameIds}
 * />
 * ```
 */
export const AgentApprovalDialogs = ({
  attachRequest,
  onApproveAttach,
  onRejectAttach,
  proposal,
  onProposalDecision,
  pageIds,
  frameIds,
}: AgentApprovalDialogsProps): React.ReactElement => {
  return (
    <>
      {attachRequest !== null && (
        <AttachApprovalDialog
          request={attachRequest}
          pageIds={pageIds}
          frameIds={frameIds}
          onApprove={onApproveAttach}
          onReject={onRejectAttach}
        />
      )}
      {proposal !== null && (
        <ProposalApprovalDialog proposal={proposal} onDecision={onProposalDecision} />
      )}
    </>
  );
}
