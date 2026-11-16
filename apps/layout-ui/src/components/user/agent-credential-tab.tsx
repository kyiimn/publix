import * as React from 'react';
import type { AgentCredentialResponse, AgentScope, IssuedAgentCredentialResponse } from '@publix/dto';
import {
  Button,
  Checkbox,
  Input,
  Label,
  Separator,
} from '@publix/ui';
import { formatDateTime } from '@/lib/utils';

type AgentCredentialTabProps = {
  credentials: AgentCredentialResponse[];
  loading: boolean;
  error: string | null;
  issued: IssuedAgentCredentialResponse | null;
  onCreate: (input: { name: string; scopes: AgentScope[] }) => Promise<void>;
  onToggle: (credential: AgentCredentialResponse) => Promise<void>;
  onDelete: (credential: AgentCredentialResponse) => Promise<void>;
  onDismissIssued: () => void;
};

const SCOPE_OPTIONS: { value: AgentScope; label: string }[] = [
  { value: 'layout:read', label: 'layout:read' },
  { value: 'layout:write', label: 'layout:write' },
];

/**
 * User-edit dialog tab for issuing and revoking the edited user's agent credentials (D-26).
 *
 * The credential is bound to the user being edited, so no user selector is shown.
 * The plaintext secret is displayed exactly once, immediately after issuance.
 *
 * @param props - The edited user's credential list plus issuance/toggle/delete handlers.
 * @returns The per-user credential management content.
 *
 * @example
 * ```tsx
 * <AgentCredentialTab
 *   credentials={credentials}
 *   loading={credentialsLoading}
 *   error={credentialsError}
 *   issued={issuedCredential}
 *   onCreate={(input) => onCreateCredential(user.uid, input)}
 *   onToggle={onToggleCredential}
 *   onDelete={onDeleteCredential}
 *   onDismissIssued={onDismissIssuedCredential}
 * />
 * ```
 */
export function AgentCredentialTab({
  credentials,
  loading,
  error,
  issued,
  onCreate,
  onToggle,
  onDelete,
  onDismissIssued,
}: AgentCredentialTabProps): React.ReactElement {
  const [name, setName] = React.useState('');
  const [scopes, setScopes] = React.useState<AgentScope[]>(['layout:read', 'layout:write']);
  const [submitting, setSubmitting] = React.useState(false);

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
      await onCreate({ name: name.trim(), scopes });
      setName('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 py-2">
      {issued !== null && (
        <div className="rounded-md border border-primary/40 bg-primary/5 p-3 text-sm">
          <p className="font-medium">발급 완료 — secret은 다시 표시되지 않습니다.</p>
          <p className="mt-1 font-mono text-xs break-all">keyId: {issued.keyId}</p>
          <p className="font-mono text-xs break-all">secret: {issued.secret}</p>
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

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="agent-credential-name">이름</Label>
          <Input
            id="agent-credential-name"
            value={name}
            placeholder="예: 오버셋 정리 에이전트"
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

      <Separator />

      {loading ? (
        <p className="text-sm text-muted-foreground">불러오는 중…</p>
      ) : credentials.length === 0 ? (
        <p className="text-sm text-muted-foreground">발급된 에이전트 키가 없습니다.</p>
      ) : (
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 pr-3 font-medium">이름</th>
                <th className="py-1 pr-3 font-medium">keyId</th>
                <th className="py-1 pr-3 font-medium">스코프</th>
                <th className="py-1 pr-3 font-medium">최근 사용</th>
                <th className="py-1 pr-3 font-medium">상태</th>
                <th className="py-1 font-medium">작업</th>
              </tr>
            </thead>
            <tbody>
              {credentials.map((credential) => (
                <tr key={credential.uid} className="border-t">
                  <td className="py-1 pr-3">{credential.name}</td>
                  <td className="py-1 pr-3 font-mono text-xs">{credential.keyId}</td>
                  <td className="py-1 pr-3 text-xs">{credential.scopes.join(', ')}</td>
                  <td className="py-1 pr-3 text-xs">{formatDateTime(credential.lastUsedAt ?? '')}</td>
                  <td className="py-1 pr-3 text-xs">
                    {credential.isUse ? 'O' : 'X'}
                  </td>
                  <td className="py-1">
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(): void => { void onToggle(credential); }}
                      >
                        {credential.isUse ? '비활성화' : '활성화'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(): void => { void onDelete(credential); }}
                      >
                        삭제
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
