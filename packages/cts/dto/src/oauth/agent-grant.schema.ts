import { z } from "zod";
import { AGENT_SCOPES } from "@publix/dto";

/**
 * Delegation grant contracts.
 *
 * A grant is the revocable unit that ties one OAuth client to one delegating
 * user. Revocation takes effect on the next request because the resource server
 * re-reads the grant on every call.
 */

/** Path parameter for one grant. */
export const agentGrantUidParamSchema = z.object({ uid: z.string().min(1) });

/** Parsed grant uid parameter. */
export type AgentGrantUidParam = z.infer<typeof agentGrantUidParamSchema>;

/** Updates mutable grant fields. */
export const updateAgentGrantSchema = z.object({
  isUse: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1).optional(),
});

/** Parsed grant update input. */
export type UpdateAgentGrantInput = z.infer<typeof updateAgentGrantSchema>;

/** Query filter for the admin grant list. */
export const agentGrantListQuerySchema = z.object({
  userUid: z.string().min(1).optional(),
});

/** Parsed grant list query. */
export type AgentGrantListQuery = z.infer<typeof agentGrantListQuerySchema>;
