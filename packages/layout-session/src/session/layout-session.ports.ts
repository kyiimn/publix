/**
 * Ports injected by the host API into the layout session WS gateway.
 *
 * CTS injects its JWT/cookie auth, `PageLayout` ownership check, `CompanyRole`
 * MCP limit, and audit log; DTP injects its own equivalents.
 *
 * @module @publix/layout-session
 */

import type { LayoutSessionHub } from './layout-session.gateway.js';

/** Human editor identity resolved from the access-token cookie. */
export type LayoutSessionUser = {
  uid: string;
  name: string;
  companyUid: string;
};

/** Audit payload emitted when a paired agent detaches because the WS closed. */
export type AgentDetachedAuditInput = {
  companyUid: string;
  userUid: string;
  layoutUid: string;
  agentKey: string;
  reason: 'ws-close';
};

/** Host-supplied auth, scope, limit, and audit adapters for the WS gateway. */
export type LayoutSessionGatewayPorts = {
  /**
   * Verifies the human editor's access-token cookie value.
   *
   * @param token - Cookie value for `access_token`.
   * @returns The user identity, or `null` when invalid.
   */
  verifyAccessToken: (token: string) => Promise<LayoutSessionUser | null>;

  /**
   * Reports whether the layout belongs to the caller's company.
   *
   * @param layoutUid - Target layout identifier.
   * @param companyUid - Caller's company.
   * @returns `true` when the layout is inside the company scope.
   */
  isLayoutOwnedByCompany: (layoutUid: string, companyUid: string) => Promise<boolean>;

  /**
   * Reads the company's MCP connection limit (`mcpLimit`; `-1` disabled, `0` unlimited).
   *
   * @param companyUid - Caller's company.
   * @returns The company MCP limit.
   */
  getMcpLimit: (companyUid: string) => Promise<number>;

  /**
   * Optional audit sink when a paired agent detaches due to WS close.
   *
   * @param input - Company/user/layout/agent identity.
   * @returns Promise resolved when the audit write settles (best-effort).
   */
  auditAgentDetached?: (input: AgentDetachedAuditInput) => Promise<void>;

  /** Optional upgrade path override; defaults to `/ws/layout`. */
  path?: string;

  /** Optional hub override; defaults to the process-wide singleton. */
  hub?: LayoutSessionHub;
};
