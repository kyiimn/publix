import * as React from 'react';
import type { AgentGrantResponse } from '@publix/dtp-dto';
import { Button } from '@publix/ui';
import { formatDateTime } from '@/lib/format-date';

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
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1 pr-3 font-medium">커넥터</th>
            <th className="py-1 pr-3 font-medium">스코프</th>
            <th className="py-1 pr-3 font-medium">최근 사용</th>
            <th className="py-1 pr-3 font-medium">상태</th>
            <th className="py-1 font-medium">작업</th>
          </tr>
        </thead>
        <tbody>
          {grants.map((grant) => {
            const revoked = grant.revokedAt !== null || !grant.isUse;
            return (
              <tr key={grant.uid} className="border-t">
                <td className="py-1 pr-3">
                  {grant.clientName !== '' ? grant.clientName : grant.clientId}
                </td>
                <td className="py-1 pr-3 text-xs">{grant.scopes.join(', ')}</td>
                <td className="py-1 pr-3 text-xs">{formatDateTime(grant.lastUsedAt ?? '')}</td>
                <td className="py-1 pr-3 text-xs">{revoked ? '해제됨' : '연결됨'}</td>
                <td className="py-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={revoked || busyUid === grant.uid}
                    onClick={(): void => onRevoke(grant)}
                  >
                    연결 해제
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
