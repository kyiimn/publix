/**
 * Scope vocabulary shared by agent credentials and OAuth grants.
 *
 * A single definition lives here so the credential-era API (being retired) and
 * the OAuth API cannot drift while both exist.
 */

/** Scopes an agent credential or OAuth grant may hold. */
export const AGENT_SCOPES = ["layout:read", "layout:write"] as const;

/** Union of agent scope values. */
export type AgentScope = (typeof AGENT_SCOPES)[number];

/** Scopes granted when the client does not narrow the request. */
export const DEFAULT_AGENT_SCOPES: AgentScope[] = ["layout:read", "layout:write"];
