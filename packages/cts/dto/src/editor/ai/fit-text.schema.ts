import { z } from "zod";

/**
 * 오버플로우 발생 시 paragraph 단락 요소의 렌더링 통계.
 * `RenderCompleteEventDetail`의 `placed`/`overflow`/`columnCount` 필드와
 * 동일한 형태를 사용한다.
 */
export const renderStatsSchema = z.object({
  /** 컨테이너 내에 실제로 배치된(보이는) 텍스트 통계. */
  placed: z.object({
    /** 배치된 글자 수 총합. */
    chars: z.number().int().nonnegative(),
    /** 배치된 라인 수. */
    lines: z.number().int().nonnegative(),
  }),
  /** 컨테이너 영역을 벗어나 숨겨진 오버플로우 텍스트 통계. */
  overflow: z.object({
    /** 오버플로우 발생 여부. */
    hasOverflow: z.boolean(),
    /** 오버플로우된 글자 수. */
    chars: z.number().int().nonnegative(),
    /** 오버플로우된 라인 수. */
    lines: z.number().int().nonnegative(),
  }),
  /** 단락이 렌더링에 사용한 컬럼 수. */
  columnCount: z.number().int().positive(),
});

export type RenderStats = z.infer<typeof renderStatsSchema>;

/**
 * POST /editor/ai/fit-text 요청 본문 스키마.
 *
 * 오버플로우가 발생한 단락의 원본 텍스트와 렌더링 통계를 전달하면,
 * 매체에 설정된 AI 프로바이더를 통해 오버플로우를 해소하는 압축 텍스트를
 * 반환한다.
 *
 * @example
 * const dto = fitTextRequestSchema.parse({
 *   mediaUid: "00000000-0000-4000-8000-000000000000",
 *   originalText: "신문 기사 원문 본문…",
 *   stats: {
 *     placed: { chars: 320, lines: 24 },
 *     overflow: { hasOverflow: true, chars: 80, lines: 6 },
 *     columnCount: 2,
 *   },
 * });
 */
export const fitTextRequestSchema = z.object({
  /** 매체 고유 식별자. MediaAiChatClient가 AI 설정을 로드하는 데 사용. */
  mediaUid: z.string().uuid(),
  /** 오버플로우가 발생한 단락의 원본 텍스트. */
  originalText: z.string().min(1),
  /** 단락 렌더링 통계. 배치/오버플로우 글자·라인 수와 컬럼 수를 포함. */
  stats: renderStatsSchema,
});

export type FitTextRequest = z.infer<typeof fitTextRequestSchema>;

/**
 * POST /editor/ai/fit-text 응답 스키마.
 *
 * AI가 작성한 압축 텍스트와 함께 사용된 모델 정보, 토큰 사용량을 반환한다.
 *
 * @example
 * const res: FitTextResponse = {
 *   content: "압축된 기사 본문…",
 *   model: "gpt-4o-mini",
 *   usage: { inputTokens: 410, outputTokens: 320 },
 * };
 */
export const fitTextResponseSchema = z.object({
  /** AI가 작성한 압축 텍스트. 오버플로우를 해소하도록 축약된 본문. */
  content: z.string(),
  /** AI 호출에 사용된 모델명. */
  model: z.string(),
  /** 토큰 사용량. */
  usage: z
    .object({
      inputTokens: z.number().int().nonnegative().optional(),
      outputTokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

export type FitTextResponse = z.infer<typeof fitTextResponseSchema>;

/**
 * GET /editor/ai/status?mediaUid=... 응답 스키마.
 *
 * 매체에 AI 설정이 활성화되어 있는지 여부를 반환한다.
 *
 * @example
 * const res: AiStatusResponse = { enabled: true };
 */
export const aiStatusResponseSchema = z.object({
  /** 매체 AI 설정 활성화 여부. isUse === true && type !== 'NONE' && apiKey && apiModel 모두 충족 시 true. */
  enabled: z.boolean(),
});

export type AiStatusResponse = z.infer<typeof aiStatusResponseSchema>;

/**
 * GET /editor/ai/status 쿼리 파라미터 스키마.
 *
 * @example
 * const query = aiStatusQuerySchema.parse({ mediaUid: "00000000-0000-4000-8000-000000000000" });
 */
export const aiStatusQuerySchema = z.object({
  mediaUid: z.string().uuid(),
});

export type AiStatusQuery = z.infer<typeof aiStatusQuerySchema>;