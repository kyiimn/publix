import * as React from 'react';
import type {
  AgentGrantResponse,
  AgentScope,
  IssuedMachineClientResponse,
  MachineClientResponse,
} from '@publix/dto';
import { Button, Checkbox, Input, Label, Separator } from '@publix/ui';
import { formatDateTime } from '@/lib/utils';
import { AgentGrantTable } from './agent-grant-table';

type AgentConnectionTabProps = {
  grants: AgentGrantResponse[];
  machineClients: MachineClientResponse[];
  loading: boolean;
  error: string | null;
  issued: IssuedMachineClientResponse | null;
  onIssueMachineClient: (input: { name: string; scopes: AgentScope[] }) => Promise<void>;
  onToggleMachineClient: (client: MachineClientResponse) => Promise<void>;
  onDeleteMachineClient: (client: MachineClientResponse) => Promise<void>;
  onRevokeGrant: (grant: AgentGrantResponse) => Promise<void>;
  onDismissIssued: () => void;
};

const SCOPE_OPTIONS: { value: AgentScope; label: string }[] = [
  { value: 'layout:read', label: 'layout:read' },
  { value: 'layout:write', label: 'layout:write' },
];

/**
 * User-dialog tab for the edited user's AI connections.
 *
 * Shows which apps are connected on the user's behalf (interactive consent) and
 * lets an administrator issue or revoke machine clients (client_credentials) for
 * server-side integrations. The plaintext client secret is displayed exactly
 * once, immediately after issuance.
 *
 * @param props - Connection lists plus issue/toggle/delete/revoke handlers.
 * @returns The per-user connection management content.
 *
 * @example
 * ```tsx
 * <AgentConnectionTab
 *   grants={grants}
 *   machineClients={machineClients}
 *   loading={loading}
 *   error={error}
 *   issued={issued}
 *   onIssueMachineClient={(input) => onIssue(user.uid, input)}
 *   onToggleMachineClient={onToggle}
 *   onDeleteMachineClient={onDelete}
 *   onRevokeGrant={onRevoke}
 *   onDismissIssued={dismiss}
 * />
 * ```
 */
export function AgentConnectionTab({
  grants,
  machineClients,
  loading,
  error,
  issued,
  onIssueMachineClient,
  onToggleMachineClient,
  onDeleteMachineClient,
  onRevokeGrant,
  onDismissIssued,
}: AgentConnectionTabProps): React.ReactElement {
  const [name, setName] = React.useState('');
  const [scopes, setScopes] = React.useState<AgentScope[]>(['layout:read', 'layout:write']);
  const [submitting, setSubmitting] = React.useState(false);

  const interactiveGrants = grants.filter((grant) => !grant.isMachine);
  const canSubmit = name.trim() !== '' && scopes.length > 0 && !submitting;

  const toggleScope = (scope: AgentScope, checked: boolean): void => {
    setScopes((previous) => {
      const next = previous.includes(scope)
        ? previous.filter((item) => item !== scope)
        : [...previous, scope];
      // At least one scope must remain selected.
      return next.length === 0 ? previous : next;
    });
  };

  const submit = async (): Promise<void> => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onIssueMachineClient({ name: name.trim(), scopes });
      setName('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 py-2">
      {issued !== null && (
        <div className="rounded-md border border-primary/40 bg-primary/5 p-3 text-sm">
          <p className="font-medium">기계 클라이언트 발급 완료 — secret은 다시 표시되지 않습니다.</p>
          <p className="mt-1 font-mono text-xs break-all">clientId: {issued.clientId}</p>
          <p className="font-mono text-xs break-all">clientSecret: {issued.clientSecret}</p>
          <Button className="mt-2" size="sm" variant="outline" onClick={onDismissIssued}>
            확인
          </Button>
        </div>
      )}

      {error !== null && (
        <div className="border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-medium">연결된 AI 서비스</h3>
        <p className="text-xs text-muted-foreground">
          사용자가 브라우저에서 직접 승인한 연결입니다. 연결을 해제하면 다음 요청부터 즉시 차단됩니다.
        </p>
        {loading ? (
          <p className="text-sm text-muted-foreground">불러오는 중…</p>
        ) : (
          <AgentGrantTable
            grants={interactiveGrants}
            emptyText="연결된 AI 서비스가 없습니다."
            onRevoke={(grant): void => { void onRevokeGrant(grant); }}
            showUser
          />
        )}
      </section>

      <Separator />

      <section className="space-y-2">
        <h3 className="text-sm font-medium">기계 클라이언트</h3>
        <p className="text-xs text-muted-foreground">
          서버·배치용입니다. clientId/clientSecret으로 토큰을 발급받아 사용합니다.
        </p>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="machine-client-name">이름</Label>
            <Input
              id="machine-client-name"
              value={name}
              placeholder="예: 야간 배치"
              onChange={(event) => {
                setName(event.target.value);
              }}
              className="w-64"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label>스코프</Label>
            <div className="flex items-center gap-4">
              {SCOPE_OPTIONS.map((option) => (
                <Label key={option.value} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={scopes.includes(option.value)}
                    onCheckedChange={(checked): void =>
                      toggleScope(option.value, checked === true)
                    }
                  />
                  <span className="font-mono text-xs">{option.label}</span>
                </Label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              layout:write는 layout:read 권한도 포함합니다.
            </p>
          </div>
          <Button onClick={(): void => { void submit(); }} disabled={!canSubmit}>
            발급
          </Button>
        </div>

        {machineClients.length === 0 ? (
          <p className="text-sm text-muted-foreground">발급된 기계 클라이언트가 없습니다.</p>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="py-1 pr-3 font-medium">이름</th>
                  <th className="py-1 pr-3 font-medium">clientId</th>
                  <th className="py-1 pr-3 font-medium">최근 사용</th>
                  <th className="py-1 pr-3 font-medium">상태</th>
                  <th className="py-1 font-medium">작업</th>
                </tr>
              </thead>
              <tbody>
                {machineClients.map((client) => (
                  <tr key={client.uid} className="border-t">
                    <td className="py-1 pr-3">{client.name}</td>
                    <td className="py-1 pr-3 font-mono text-xs">{client.clientId}</td>
                    <td className="py-1 pr-3 text-xs">
                      {formatDateTime(client.lastUsedAt ?? '')}
                    </td>
                    <td className="py-1 pr-3 text-xs">{client.isUse ? 'O' : 'X'}</td>
                    <td className="py-1">
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={(): void => { void onToggleMachineClient(client); }}
                        >
                          {client.isUse ? '비활성화' : '활성화'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={(): void => { void onDeleteMachineClient(client); }}
                        >
                          폐기
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
