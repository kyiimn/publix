import * as React from "react";
import { Button, Card, Checkbox, Label, Separator, cn } from "@publix/ui";
import type { LayoutOp, ProposalMessage, SessionScope } from "@publix/dto";
import { LayoutOpSchema, layoutOpTargetIds } from "@publix/dto";
import type { AgentActivityLogEntry, AttachApprovalRequest } from "@/lib/live-session-client";

type ScopeKind = SessionScope["kind"];

type AgentActivityPanelProps = {
  /** Pending pairing request; renders the Y/N + scope UI when present. */
  attachRequest: AttachApprovalRequest | null;
  onApproveAttach: (scope: SessionScope) => void;
  onRejectAttach: () => void;
  /** Pending destructive-op approval. */
  proposal: ProposalMessage | null;
  onProposalDecision: (approved: boolean) => void;
  activity: AgentActivityLogEntry[];
  pageIds: string[];
  frameIds: string[];
  pairedAgentName: string | null;
  className?: string;
};

type ScopePickerProps = {
  kind: ScopeKind;
  onKindChange: (kind: ScopeKind) => void;
  pageIds: string[];
  frameIds: string[];
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
};

const SCOPE_KIND_LABELS: Record<ScopeKind, string> = {
  document: "지면 전체",
  pages: "페이지 선택",
  frames: "프레임 선택",
};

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
        <div className="max-h-32 overflow-auto rounded-md border p-2">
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
 * Each entry is validated against `LayoutOpSchema`; target ids are resolved
 * via `layoutOpTargetIds`. Unparseable entries render a generic placeholder.
 */
const OpSummaryList = ({ ops }: OpSummaryListProps): React.ReactElement => (
  <div className="max-h-32 overflow-auto rounded-md border p-2">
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

/**
 * Floating editor panel for agent pairing approval, destructive-op approval,
 * and the recent agent tool log (D-4, D-8, D-15).
 *
 * @param props - Pending requests, decision handlers, and activity entries.
 * @returns The panel, or null when there is nothing to show.
 *
 * @example
 * ```tsx
 * <AgentActivityPanel
 *   attachRequest={attachRequest}
 *   onApproveAttach={approve}
 *   onRejectAttach={reject}
 *   proposal={proposal}
 *   onProposalDecision={decide}
 *   activity={activity}
 *   pageIds={summary.pages.map((p) => p.id)}
 *   frameIds={summary.pages.flatMap((p) => p.frames.map((f) => f.id))}
 *   pairedAgentName={pairedAgentName}
 * />
 * ```
 */
export function AgentActivityPanel({
  attachRequest,
  onApproveAttach,
  onRejectAttach,
  proposal,
  onProposalDecision,
  activity,
  pageIds,
  frameIds,
  pairedAgentName,
  className,
}: AgentActivityPanelProps): React.ReactElement | null {
  const [kind, setKind] = React.useState<ScopeKind>("document");
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());

  // Each attach request arrives as a fresh object from the WS layer; reset the
  // scope picker so a stale selection from a previous request never leaks into
  // the next approval decision.
  React.useEffect(() => {
    if (attachRequest === null) return;
    setKind("document");
    setSelected(new Set());
  }, [attachRequest]);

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
      onApproveAttach({ kind });
      return;
    }
    const ids = [...selected];
    if (ids.length === 0) return;
    onApproveAttach(kind === "pages" ? { kind, pageIds: ids } : { kind, frameIds: ids });
  };

  if (attachRequest === null && proposal === null && activity.length === 0 && pairedAgentName === null) {
    return null;
  }

  return (
    <Card className={cn("absolute right-4 top-16 z-100000 w-80 gap-3 p-3 text-xs shadow-lg", className)}>
      {attachRequest !== null && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">AI 에이전트 접근 요청</p>
          <p className="text-muted-foreground">
            <span className="font-medium text-foreground">{attachRequest.name}</span>
            <span className="ml-1">({attachRequest.agentKey})</span>
          </p>
          <ScopePicker
            kind={kind}
            onKindChange={setKind}
            pageIds={pageIds}
            frameIds={frameIds}
            selected={selected}
            onToggle={toggle}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="outline" onClick={onRejectAttach}>
              거절
            </Button>
            <Button type="button" size="sm" onClick={approve}>
              승인
            </Button>
          </div>
          <Separator />
        </div>
      )}

      {proposal !== null && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">파괴 작업 승인</p>
          <p className="text-muted-foreground">{proposal.intent}</p>
          <OpSummaryList ops={proposal.ops} />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={(): void => onProposalDecision(false)}
            >
              거절
            </Button>
            <Button type="button" size="sm" onClick={(): void => onProposalDecision(true)}>
              승인
            </Button>
          </div>
          <Separator />
        </div>
      )}

      {pairedAgentName !== null && (
        <p className="text-muted-foreground">
          연결됨: <span className="font-medium text-foreground">{pairedAgentName}</span>
        </p>
      )}

      {activity.length > 0 && (
        <div className="flex max-h-40 flex-col gap-1 overflow-auto">
          {activity.slice(-10).reverse().map((entry, index) => (
            <div key={`${entry.at}-${index}`} className="flex items-center justify-between gap-2">
              <span className="truncate">{entry.intent ?? entry.tool}</span>
              <span className={entry.ok ? "text-green-600" : "text-destructive"}>
                {entry.ok ? "적용" : (entry.code ?? "실패")}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
