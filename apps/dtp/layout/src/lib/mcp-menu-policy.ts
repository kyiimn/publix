import { MCP_LIMIT_DISABLED } from '@publix/dto';

/**
 * Whether the sidebar "MCP 관리" entry should be shown.
 *
 * @param mcpLimit - `AuthUserResponse.mcpLimit` (may be undefined while loading)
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
