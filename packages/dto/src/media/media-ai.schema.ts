import { z } from "zod";

/**
 * AI provider type for a media.
 * Mirrors the Prisma `AIType` enum.
 */
export const aiTypeSchema = z.enum(["NONE", "OPENAI", "CLAUDE", "GEMINI", "CUSTOM"]);

export type AIType = z.infer<typeof aiTypeSchema>;

export const AI_TYPE_LABELS: Record<AIType, string> = {
  NONE: "사용 안 함",
  OPENAI: "OpenAI",
  CLAUDE: "Claude",
  GEMINI: "Gemini",
  CUSTOM: "CUSTOM",
};

/**
 * Schema for upserting (create or update) a MediaAIInfo row.
 *
 * Validation rules (per product spec):
 * - `type === "CUSTOM"` → `apiUrl` is required.
 * - `type !== "NONE"`  → `apiKey` and `apiModel` are required.
 * - `type === "NONE"`  → `apiKey`, `apiUrl`, `apiModel` are all optional / cleared.
 *
 * The single endpoint does upsert because MediaAIInfo has a unique constraint
 * on `mediaUid` (1:1 with MediaInfo).
 *
 * @example
 * // CUSTOM provider — apiUrl required
 * { type: "CUSTOM", apiUrl: "https://api.example.com/v1", apiKey: "sk-...", apiModel: "gpt-4o", isUse: true }
 *
 * @example
 * // OPENAI provider — apiUrl optional
 * { type: "OPENAI", apiKey: "sk-...", apiModel: "gpt-4o", isUse: true }
 *
 * @example
 * // Disable AI — type NONE clears credentials
 * { type: "NONE", isUse: false }
 */
export const upsertMediaAiSchema = z
  .object({
    type: aiTypeSchema.default("NONE"),
    apiKey: z.string().max(512).nullish(),
    apiUrl: z.string().url().max(1024).nullish(),
    apiModel: z.string().max(128).nullish(),
    isUse: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.type === "CUSTOM" && (!data.apiUrl || data.apiUrl.trim() === "")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["apiUrl"],
        message: "CUSTOM 타입에서는 API URL이 필수입니다.",
      });
    }
    if (data.type !== "NONE") {
      if (!data.apiKey || data.apiKey.trim() === "") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["apiKey"],
          message: "AI 타입이 NONE이 아닌 경우 API Key가 필수입니다.",
        });
      }
      if (!data.apiModel || data.apiModel.trim() === "") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["apiModel"],
          message: "AI 타입이 NONE이 아닌 경우 API Model이 필수입니다.",
        });
      }
    }
  });

export type UpsertMediaAiRequest = z.infer<typeof upsertMediaAiSchema>;