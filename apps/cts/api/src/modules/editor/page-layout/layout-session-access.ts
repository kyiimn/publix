import { MCP_LIMIT_DISABLED } from "@publix/cts-dto";

/** WebSocket close codes used by the layout session gateway. */
export const LAYOUT_CLOSE_UNAUTHORIZED = 4001;
export const LAYOUT_CLOSE_SCOPE_MISMATCH = 4003;
export const LAYOUT_CLOSE_MCP_DISABLED = 4004;

/** A refusal to register a layout session, with the close code to send. */
export type HelloRejection = {
  reason: "AGENT_SCOPE_MISMATCH" | "MCP_DISABLED";
  code: number;
};

/**
 * Decides whether a `hello` frame must be rejected before the session is registered.
 *
 * Ownership is checked first (unchanged semantics), then the company MCP limit.
 *
 * @param owned - Whether the layout belongs to the caller's company
 * @param mcpLimit - `CompanyRole.mcpLimit` for the caller's company
 * @returns The rejection (reason + close code), or `null` to register
 * @throws 없음
 *
 * @example
 * ```typescript
 * const rejection = resolveHelloRejection(owned, mcpLimit);
 * if (rejection) { revoke(socket, rejection.reason, rejection.code); return; }
 * ```
 */
export const resolveHelloRejection = (owned: boolean, mcpLimit: number): HelloRejection | null => {
  if (!owned) return { reason: "AGENT_SCOPE_MISMATCH", code: LAYOUT_CLOSE_SCOPE_MISMATCH };
  if (mcpLimit === MCP_LIMIT_DISABLED) return { reason: "MCP_DISABLED", code: LAYOUT_CLOSE_MCP_DISABLED };
  return null;
};
