import * as React from 'react';
import type { AgentCredentialResponse, AgentScope, IssuedAgentCredentialResponse } from '@publix/dto';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  Separator,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';

type AgentCredentialPanelProps = {
  credentials: AgentCredentialResponse[];
  users: { uid: string; name: string }[];
  loading: boolean;
  error: string | null;
  issued: IssuedAgentCredentialResponse | null;
  onCreate: (input: { userUid: string; name: string; scopes: AgentScope[] }) => Promise<void>;
  onToggle: (credential: AgentCredentialResponse) => Promise<void>;
  onDelete: (credential: AgentCredentialResponse) => Promise<void>;
  onDismissIssued: () => void;
};

const SCOPE_OPTIONS: { value: AgentScope; label: string }[] = [
  { value: 'layout:read', label: 'layout:read' },
  { value: 'layout:write', label: 'layout:write' },
];

const formatDateTime = (value: string | null): string =>
  value === null ? '-' : new Date(value).toLocaleString('ko-KR');

/**
 * User-management section for issuing and revoking agent credentials (D-26).
 *
 * The plaintext secret is shown exactly once, immediately after issuance.
 *
 * @param props - Credential list plus issuance/toggle/delete handlers.
 * @returns The credential management card.
 *
 * @example
 * ```tsx
 * <AgentCredentialPanel
 *   credentials={credentials}
 *   users={data.items}
 *   loading={credLoading}
 *   error={credError}
 *   issued={issued}
 *   onCreate={handleCreate}
 *   onToggle={handleToggle}
 *   onDelete={handleDelete}
 *   onDismissIssued={() => setIssued(null)}
 * />
 * ```
 */
export function AgentCredentialPanel({
  credentials,
  users,
  loading,
  error,
  issued,
  onCreate,
  onToggle,
  onDelete,
  onDismissIssued,
}: AgentCredentialPanelProps): React.ReactElement {
  const [userUid, setUserUid] = React.useState('');
  const [name, setName] = React.useState('');
  const [scopes, setScopes] = React.useState<AgentScope[]>(['layout:read', 'layout:write']);
  const [submitting, setSubmitting] = React.useState(false);

  const canSubmit = userUid !== '' && name.trim() !== '' && scopes.length > 0 && !submitting;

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
      await onCreate({ userUid, name: name.trim(), scopes });
      setName('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="shrink-0">
      <CardHeader>
        <CardTitle>에이전트 키</CardTitle>
        <CardDescription>
          AI 에이전트가 이 사용자로 지면을 읽고 편집할 수 있도록 access/secret 키를 발급합니다.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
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
            <Label htmlFor="agent-credential-user">사용자</Label>
            <Select
              value={userUid}
              onValueChange={(value): void => setUserUid(value ?? '')}
            >
              <SelectTrigger id="agent-credential-user" className="w-48">
                <SelectValue placeholder="사용자 선택">
                  {userUid !== ''
                    ? (users.find((user) => user.uid === userUid)?.name ?? '사용자 선택')
                    : '사용자 선택'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {users.map((user) => (
                  <SelectItem key={user.uid} value={user.uid}>
                    {user.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
                  <th className="py-1 pr-3 font-medium">사용자</th>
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
                    <td className="py-1 pr-3 text-xs">{credential.userName ?? credential.userUid}</td>
                    <td className="py-1 pr-3 font-mono text-xs">{credential.keyId}</td>
                    <td className="py-1 pr-3 text-xs">{credential.scopes.join(', ')}</td>
                    <td className="py-1 pr-3 text-xs">{formatDateTime(credential.lastUsedAt)}</td>
                    <td className="py-1 pr-3 text-xs">
                      {credential.isUse ? '활성' : '비활성'}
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
      </CardContent>
    </Card>
  );
}
