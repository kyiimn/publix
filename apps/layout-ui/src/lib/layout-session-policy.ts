import { MCP_LIMIT_DISABLED } from '@publix/dto';

/**
 * Whether the editor should open a `/ws/layout` layout session.
 *
 * Mirrors the guard in `layout-editor.tsx` (no session when the layout uid is
 * absent or the role is viewer). A company with MCP disabled (`-1`) must not
 * attempt the socket at all.
 *
 * @param isPressed - True when the page is open in viewer/pressed mode
 * @param mcpLimit - `MeResponse.mcpLimit` (undefined while `/auth/me` loads)
 * @returns `true` when `layoutSessionLayoutUid` should be passed
 * @throws 없음
 *
 * @example
 * ```typescript
 * {...(shouldConnectLayoutSession(isPressed, user?.mcpLimit) ? { layoutSessionLayoutUid: editingUid } : {})}
 * ```
 */
export const shouldConnectLayoutSession = (
  isPressed: boolean,
  mcpLimit: number | undefined,
): boolean => !isPressed && mcpLimit !== MCP_LIMIT_DISABLED;
