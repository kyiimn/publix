import { z } from "zod";

/** Editor tab session identifier carried by lock and content-write requests. */
export const editorSessionIdSchema = z.string().trim().min(1).max(128);

/** Request body for lock acquire/heartbeat/unlock endpoints. */
export const editorSessionSchema = z.object({
  sessionId: editorSessionIdSchema,
});

export type EditorSessionRequest = z.infer<typeof editorSessionSchema>;
