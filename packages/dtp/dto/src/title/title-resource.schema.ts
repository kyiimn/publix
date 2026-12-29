import { z } from "zod";

/** Title-level font policy mode. */
export const titleFontPolicyModeSchema = z.enum([
  "INHERIT_ALL",
  "ALLOWLIST",
  "EXTEND",
]);

/** Title-level font policy mode. */
export type TitleFontPolicyMode = z.infer<typeof titleFontPolicyModeSchema>;

/** Title-level color override operation. */
export const titleColorOperationSchema = z.enum([
  "OVERRIDE",
  "EXTEND",
  "HIDE",
]);

/** Title-level color override operation. */
export type TitleColorOperation = z.infer<typeof titleColorOperationSchema>;

const titleFontPolicyItemSchema = z.object({
  fontUid: z.string().uuid(),
  sort: z.number().int().default(0),
});

/** Schema for setting a title's font policy. */
export const fontPolicySchema = z.object({
  policyMode: titleFontPolicyModeSchema,
  items: z.array(titleFontPolicyItemSchema),
});

const cmykChannelSchema = z.number().int().min(0).max(100);

const colorOverrideItemSchema = z.object({
  swatchKey: z
    .string()
    .min(1)
    .max(100)
    .refine((val) => val.trim().length > 0 && val === val.trim(), {
      message: 'swatchKey는 공백 전용이거나 앞뒤 공백을 포함할 수 없습니다.',
    }),
  operation: titleColorOperationSchema,
  c: cmykChannelSchema.nullable().optional(),
  m: cmykChannelSchema.nullable().optional(),
  y: cmykChannelSchema.nullable().optional(),
  k: cmykChannelSchema.nullable().optional(),
  sort: z.number().int().default(0),
});

/**
 * Schema for setting a title's color override.
 * `OVERRIDE`/`EXTEND` require all four CMYK channels; `HIDE` forbids any
 * numeric CMYK value (channels must be null or omitted).
 */
export const colorOverrideSchema = z
  .object({
    items: z.array(colorOverrideItemSchema),
  })
  .superRefine((data, ctx) => {
    const channels = ["c", "m", "y", "k"] as const;
    data.items.forEach((item, index) => {
      if (item.operation === "HIDE") {
        for (const channel of channels) {
          const value = item[channel];
          if (value !== undefined && value !== null) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "HIDE 항목에는 c/m/y/k 값을 지정할 수 없습니다",
              path: ["items", index, channel],
            });
          }
        }
        return;
      }

      for (const channel of channels) {
        const value = item[channel];
        if (value === undefined || value === null) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${item.operation} 항목에는 c/m/y/k가 모두 필요합니다`,
            path: ["items", index, channel],
          });
        }
      }
    });
  });

export type FontPolicyRequest = z.infer<typeof fontPolicySchema>;
export type ColorOverrideRequest = z.infer<typeof colorOverrideSchema>;
