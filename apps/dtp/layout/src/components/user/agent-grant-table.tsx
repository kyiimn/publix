import * as React from 'react';
import type { AgentGrantResponse } from '@publix/dtp-dto';
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@publix/ui';
import { formatDateTime } from '@publix/dtp-ui';

type AgentGrantTableProps = {
  grants: AgentGrantResponse[];
  emptyText: string;
  onRevoke: (grant: AgentGrantResponse) => void;
  busyUid?: string | null;
};

/**
 * Connection table used by the self-service MCP dialog.
 *
 * @param props - Grants, empty-state text, revoke handler, and busy state.
 * @returns The table, or the empty-state paragraph.
 * @throws This function does not throw.
 */
export const AgentGrantTable = ({
  grants,
  emptyText,
  onRevoke,
  busyUid = null,
}: AgentGrantTableProps): React.ReactElement => {
  if (grants.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  }

  return (
    <div className="overflow-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>커넥터</TableHead>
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
                <TableCell>
                  {grant.clientName !== '' ? grant.clientName : grant.clientId}
                </TableCell>
                <TableCell className="text-xs">{grant.scopes.join(', ')}</TableCell>
                <TableCell className="text-xs">{formatDateTime(grant.lastUsedAt ?? '')}</TableCell>
                <TableCell className="text-xs">{revoked ? '해제됨' : '연결됨'}</TableCell>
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
};
