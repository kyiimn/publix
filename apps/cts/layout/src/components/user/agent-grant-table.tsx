import * as React from 'react';
import type { AgentGrantResponse } from '@publix/cts-dto';
import { Button, Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@publix/ui';
import { formatDateTime } from '@/lib/utils';

type AgentGrantTableProps = {
  grants: AgentGrantResponse[];
  emptyText: string;
  onRevoke: (grant: AgentGrantResponse) => void;
  busyUid?: string | null;
  showUser?: boolean;
};

/**
 * Shared connection table used by the admin user dialog and the self-service
 * MCP dialog.
 *
 * Extracted so both surfaces render grants identically instead of keeping two
 * near-identical tables in sync.
 *
 * @param props - Grants, empty-state text, revoke handler, and display options.
 * @returns The table, or the empty-state paragraph.
 *
 * @example
 * ```tsx
 * <AgentGrantTable grants={grants} emptyText="연결된 서비스가 없습니다." onRevoke={revoke} showUser />
 * ```
 */
export function AgentGrantTable({
  grants,
  emptyText,
  onRevoke,
  busyUid = null,
  showUser = false,
}: AgentGrantTableProps): React.ReactElement {
  if (grants.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  }

  return (
    <div className="overflow-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>커넥터</TableHead>
            {showUser && <TableHead>위임 사용자</TableHead>}
            <TableHead>스코프</TableHead>
            <TableHead>최근 사용</TableHead>
            <TableHead>상태</TableHead>
            <TableHead>작업</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {grants.map((grant) => {
            const revoked = grant.revokedAt !== null || !grant.isUse;
            return (
              <TableRow key={grant.uid}>
                <TableCell>{grant.clientName !== '' ? grant.clientName : grant.clientId}</TableCell>
                {showUser && (
                  <TableCell>{grant.userName ?? grant.userUid}</TableCell>
                )}
                <TableCell>{grant.scopes.join(', ')}</TableCell>
                <TableCell>
                  {formatDateTime(grant.lastUsedAt ?? '')}
                </TableCell>
                <TableCell>{revoked ? '해제됨' : '연결됨'}</TableCell>
                <TableCell>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={revoked || busyUid === grant.uid}
                    onClick={(): void => onRevoke(grant)}
                  >
                    연결 해제
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
