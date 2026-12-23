import { z } from "zod";

/** Path parameter for one delegation grant. */
export const agentGrantUidParamSchema = z.object({ uid: z.string().min(1) });

/** Parsed grant uid parameter. */
export type AgentGrantUidParam = z.infer<typeof agentGrantUidParamSchema>;
