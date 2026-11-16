import { z } from "zod";

/**
 * Agent credential management and token-exchange contracts.
 *
 * Credentials are issued per delegating user (D-19) and listed in the user
 * management screen (D-26). The plaintext secret is returned exactly once, at
 * issuance; only a bcrypt hash is stored.
 *
 * @example
 * ```typescript
 * import { createAgentCredentialSchema } from "@publix/dto";
 *
 * const dto = createAgentCredentialSchema.parse({
 *   userUid: "user-1",
 *   name: "오버셋 정리 에이전트",
 * });
 * ```
 */

/** Scopes an agent credential may hold. */
export const AGENT_SCOPES = ["layout:read", "layout:write"] as const;

/** Union of agent scope values. */
export type AgentScope = (typeof AGENT_SCOPES)[number];

/** Creates a credential for a delegating user. */
export const createAgentCredentialSchema = z.object({
  userUid: z.string().min(1),
  name: z.string().min(1).max(100),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1).default(["layout:read", "layout:write"]),
  expiresAt: z.string().datetime().nullable().optional(),
});

/** Parsed credential creation input. */
export type CreateAgentCredentialInput = z.infer<typeof createAgentCredentialSchema>;

/**
 * Creates a credential for the authenticated caller (self-service).
 *
 * Unlike `createAgentCredentialSchema`, the delegating `userUid` is derived from
 * the caller's identity and must never be supplied by the client.
 */
export const createOwnAgentCredentialSchema = z.object({
  name: z.string().min(1).max(100),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1).default(["layout:read", "layout:write"]),
  expiresAt: z.string().datetime().nullable().optional(),
});

/** Parsed self-service credential creation input. */
export type CreateOwnAgentCredentialInput = z.infer<typeof createOwnAgentCredentialSchema>;

/** Updates mutable credential fields. */
export const updateAgentCredentialSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1).optional(),
  isUse: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

/** Parsed credential update input. */
export type UpdateAgentCredentialInput = z.infer<typeof updateAgentCredentialSchema>;

/** Path parameter for credential endpoints. */
export const agentCredentialUidParamSchema = z.object({
  uid: z.string().min(1),
});

/** Parsed credential uid param. */
export type AgentCredentialUidParam = z.infer<typeof agentCredentialUidParamSchema>;

/** Query filter for credential lists. */
export const agentCredentialListQuerySchema = z.object({
  userUid: z.string().min(1).optional(),
});

/** Parsed credential list query. */
export type AgentCredentialListQuery = z.infer<typeof agentCredentialListQuerySchema>;
