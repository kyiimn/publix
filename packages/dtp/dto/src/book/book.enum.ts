import type {
  BookChapterModeSchema,
  BookNumberFormatSchema,
  BookPageOrderPolicySchema,
} from "@publix/dto";
import type { z } from "zod";

/** 북 전역 페이지 번호 연속 규칙. */
export type BookPageOrderPolicy = z.infer<typeof BookPageOrderPolicySchema>;

/** 페이지·챕터 번호 서식. */
export type BookNumberFormat = z.infer<typeof BookNumberFormatSchema>;

/** 챕터 번호 모드. */
export type BookChapterMode = z.infer<typeof BookChapterModeSchema>;
