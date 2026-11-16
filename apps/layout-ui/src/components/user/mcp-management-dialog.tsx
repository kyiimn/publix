import * as React from 'react';
import type { AgentCredentialResponse, AgentScope, IssuedAgentCredentialResponse } from '@publix/dto';
import { fetchApi, getErrorMessage } from '@publix/core';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@publix/ui';
import { AgentCredentialTab } from './agent-credential-tab';

interface McpManagementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Self-service MCP key management dialog (D-19).
 *
 * Lists, issues, toggles, and revokes the authenticated user's own agent
 * credentials via `GET/POST/PATCH/DELETE /agent/credential`. The delegating
 * user is the caller, so no user selector is shown.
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
  const [credentials, setCredentials] = React.useState<AgentCredentialResponse[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [issued, setIssued] = React.useState<IssuedAgentCredentialResponse | null>(null);

  const refreshCredentials = React.useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const items = await fetchApi<AgentCredentialResponse[]>('/agent/credential');
      setCredentials(items ?? []);
    } catch (err) {
      setError(getErrorMessage(err, 'MCP 키 목록을 불러오지 못했습니다.'));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    setIssued(null);
    void refreshCredentials();
  }, [open, refreshCredentials]);

  const handleCreate = React.useCallback(
    async (input: { name: string; scopes: AgentScope[] }): Promise<void> => {
      try {
        const created = await fetchApi<IssuedAgentCredentialResponse>('/agent/credential', {
          method: 'POST',
          body: JSON.stringify(input),
        });
        if (!created) throw new Error('MCP 키를 발급하지 못했습니다.');
        setIssued(created);
        await refreshCredentials();
      } catch (err) {
        setError(getErrorMessage(err, 'MCP 키 발급에 실패했습니다.'));
      }
    },
    [refreshCredentials],
  );

  const handleToggle = React.useCallback(
    async (credential: AgentCredentialResponse): Promise<void> => {
      try {
        await fetchApi(`/agent/credential/${credential.uid}`, {
          method: 'PATCH',
          body: JSON.stringify({ isUse: !credential.isUse }),
        });
        await refreshCredentials();
      } catch (err) {
        setError(getErrorMessage(err, 'MCP 키 상태 변경에 실패했습니다.'));
      }
    },
    [refreshCredentials],
  );

  const handleDelete = React.useCallback(
    async (credential: AgentCredentialResponse): Promise<void> => {
      try {
        await fetchApi(`/agent/credential/${credential.uid}`, { method: 'DELETE' });
        await refreshCredentials();
      } catch (err) {
        setError(getErrorMessage(err, 'MCP 키 삭제에 실패했습니다.'));
      }
    },
    [refreshCredentials],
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
            내 계정의 MCP 키를 발급·관리합니다. AI 에이전트가 이 키로 지면을 읽고 편집할 수 있습니다.
          </DialogDescription>
        </DialogHeader>
        <AgentCredentialTab
          credentials={credentials}
          loading={loading}
          error={error}
          issued={issued}
          onCreate={handleCreate}
          onToggle={handleToggle}
          onDelete={handleDelete}
          onDismissIssued={(): void => setIssued(null)}
        />
      </DialogContent>
    </Dialog>
  );
}
