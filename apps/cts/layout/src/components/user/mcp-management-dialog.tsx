import * as React from 'react';
import type { AgentGrantResponse } from '@publix/cts-dto';
import { fetchApi, getErrorMessage } from '@publix/core';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@publix/ui';
import { AgentGrantTable } from './agent-grant-table';

interface McpManagementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Self-service view of the authenticated user's AI connections.
 *
 * Connections are created by consent: the user approves an app in the browser
 * authorization screen when the app asks to connect. This dialog only lists and
 * revokes them, via `GET/DELETE /agent/grants`.
 *
 * @param props - Open state and its setter.
 * @returns The MCP management dialog.
 *
 * @example
 * ```tsx
 * <McpManagementDialog open={mcpOpen} onOpenChange={setMcpOpen} />
 * ```
 */
export function McpManagementDialog({
  open,
  onOpenChange,
}: McpManagementDialogProps): React.ReactElement {
  const [grants, setGrants] = React.useState<AgentGrantResponse[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busyUid, setBusyUid] = React.useState<string | null>(null);

  const refreshGrants = React.useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const items = await fetchApi<AgentGrantResponse[]>('/agent/grants');
      setGrants(items ?? []);
    } catch (err) {
      setError(getErrorMessage(err, '연결 목록을 불러오지 못했습니다.'));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    void refreshGrants();
  }, [open, refreshGrants]);

  const handleRevoke = React.useCallback(
    async (grant: AgentGrantResponse): Promise<void> => {
      setBusyUid(grant.uid);
      try {
        await fetchApi(`/agent/grants/${grant.uid}`, { method: 'DELETE' });
        await refreshGrants();
      } catch (err) {
        setError(getErrorMessage(err, '연결 해제에 실패했습니다.'));
      } finally {
        setBusyUid(null);
      }
    },
    [refreshGrants],
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>MCP 관리</DialogTitle>
          <DialogDescription>
            내 계정으로 연결된 AI 서비스를 확인하고 해제합니다. 새 연결은 AI 서비스에서 publix를
            연결할 때 열리는 승인 화면에서 이루어집니다.
          </DialogDescription>
        </DialogHeader>

        {error !== null && (
          <div className="border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <p className="text-sm text-muted-foreground">불러오는 중…</p>
        ) : (
          <AgentGrantTable
            grants={grants}
            emptyText="연결된 AI 서비스가 없습니다."
            onRevoke={(grant): void => { void handleRevoke(grant); }}
            busyUid={busyUid}
          />
        )}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>닫기</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
