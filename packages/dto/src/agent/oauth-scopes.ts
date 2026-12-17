/**
 * Scope vocabulary shared by agent credentials and OAuth grants.
 *
 * A single definition lives here so the layout agent surface (CTS/DTP) cannot
 * drift.
 *
 * @module @publix/dto
 */

/** Scopes an agent credential or OAuth grant may hold. */
export const AGENT_SCOPES = ["layout:read", "layout:write"] as const;

/** Union of agent scope values. */
export type AgentScope = (typeof AGENT_SCOPES)[number];

/** Scopes granted when the client does not narrow the request. */
export const DEFAULT_AGENT_SCOPES: AgentScope[] = ["layout:read", "layout:write"];
