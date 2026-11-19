import { MCP_LIMIT_DISABLED } from '@publix/cts-dto';

/**
 * Whether the sidebar "MCP 관리" entry should be shown.
 *
 * A `-1` company has MCP disabled, so the menu (and its grants dialog entry
 * point) must be hidden. `undefined` occurs while `/auth/me` is still loading;
 * keep the entry visible then to match existing behaviour.
 *
 * @param mcpLimit - `MeResponse.mcpLimit` (may be undefined while loading)
 * @returns `true` when the menu should render
 * @throws 없음
 *
 * @example
 * ```typescript
 * {shouldShowMcpManagement(user?.mcpLimit) && <DropdownMenuItem>MCP 관리</DropdownMenuItem>}
 * ```
 */
export const shouldShowMcpManagement = (mcpLimit: number | undefined): boolean =>
  mcpLimit !== MCP_LIMIT_DISABLED;
