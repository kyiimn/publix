import { z } from "zod";
import { aiTypeSchema } from "./media-ai.schema.js";

/**
 * Query schema for the AI models list endpoint.
 * - `type` is required to select the provider.
 * - `apiKey` is required when `type !== "NONE"` (passed to the provider SDK).
 * - `apiUrl` is required when `type === "CUSTOM"` (the endpoint to query for models).
 *
 * @example
 * // CUSTOM provider — fetch models from custom endpoint
 * { type: "CUSTOM", apiKey: "sk-...", apiUrl: "https://api.example.com/v1" }
 *
 * @example
 * // OPENAI provider — fetch models via official SDK
 * { type: "OPENAI", apiKey: "sk-..." }
 */
export const aiModelsQuerySchema = z.object({
  type: aiTypeSchema,
  apiKey: z.string().min(1).max(512),
  apiUrl: z.string().url().max(1024).optional(),
});

export type AiModelsQuery = z.infer<typeof aiModelsQuerySchema>;

/** Response shape for the AI models list endpoint. */
export type AiModelsResponse = {
  models: string[];
};