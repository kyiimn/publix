/**
 * Whether the editor should open a `/ws/layout` layout session.
 *
 * The host resolves its own MCP entitlement (for example a company limit) into
 * a boolean, so the editor does not depend on host billing/domain constants.
 * `undefined` means the entitlement is not known yet (auth still loading) and
 * is treated as enabled, matching the previous behavior.
 *
 * @param isPressed - True when the page is open in viewer/pressed mode
 * @param mcpEnabled - Host-resolved MCP availability; `undefined` while loading
 * @returns `true` when `layoutSessionLayoutUid` should be passed
 * @throws 없음
 *
 * @example
 * ```typescript
 * const mcpEnabled = resolveMcpEnabled(user); // host-defined
 * {...(shouldConnectLayoutSession(isPressed, mcpEnabled) ? { layoutSessionLayoutUid: editingUid } : {})}
 * ```
 */
export const shouldConnectLayoutSession = (
  isPressed: boolean,
  mcpEnabled: boolean | undefined,
): boolean => !isPressed && mcpEnabled !== false;
