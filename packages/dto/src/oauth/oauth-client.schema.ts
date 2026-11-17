import { z } from "zod";
import { AGENT_SCOPES, DEFAULT_AGENT_SCOPES } from "./scopes.js";

/**
 * Machine-client (client_credentials) management contracts.
 *
 * A machine client is a confidential OAuth client whose grant delegates to one
 * user. Issuance therefore takes the delegating `userUid` explicitly — the same
 * admin-delegation use case the retired agent credential served (D-26).
 */

/** Creates a machine client and its 1:1 delegating grant. */
export const createMachineClientSchema = z.object({
  userUid: z.string().min(1),
  name: z.string().min(1).max(100),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1).default(DEFAULT_AGENT_SCOPES),
});

/** Parsed machine-client creation input. */
export type CreateMachineClientInput = z.infer<typeof createMachineClientSchema>;

/** Path parameter for one machine client. */
export const machineClientUidParamSchema = z.object({ uid: z.string().min(1) });

/** Parsed machine-client uid parameter. */
export type MachineClientUidParam = z.infer<typeof machineClientUidParamSchema>;

/** Updates mutable machine-client fields. */
export const updateMachineClientSchema = z.object({ isUse: z.boolean() });

/** Parsed machine-client update input. */
export type UpdateMachineClientInput = z.infer<typeof updateMachineClientSchema>;

/** Machine client metadata. The secret exists only in {@link IssuedMachineClientResponse}. */
export type MachineClientResponse = {
  uid: string;
  clientId: string;
  name: string;
  scopes: string[];
  isUse: boolean;
  userUid: string;
  userName: string | null;
  /** Grant created alongside the client (1:1). */
  grantUid: string;
  lastUsedAt: string | null;
  createdAt: string;
};

/** Issuance result — `clientSecret` is returned exactly once and never persisted in plaintext. */
export type IssuedMachineClientResponse = MachineClientResponse & {
  clientSecret: string;
};
