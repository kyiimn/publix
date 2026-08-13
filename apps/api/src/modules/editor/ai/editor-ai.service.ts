import { MediaAiChatClient } from "@/modules/admin/media/media-ai-chat";
import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import type { AiStatusResponse, FitTextRequest, FitTextResponse } from "@paper-gen/dto";
import { assertMediaOwnership } from "@/lib/scope-assertions";

const logger = createLogger("EditorAiService");

/**
 * 단락 오버플로우 해소를 위한 분량 조정 지시 systemPrompt를 구성한다.
 *
 * 신문 기사의 사실·논조·어투를 유지하면서, 오버플로우된 만큼만 줄여서
 * 배치 영역에 맞추도록 지시한다. 과도한 축약(요약)을 방지하고,
 * 줄바꿈/문단바꿈은 엔터 1번만 사용하도록 지시한다.
 *
 * @param targetChars - 목표 글자 수 (배치된 영역에 맞는 상한선)
 * @returns system prompt 문자열
 *
 * @example
 * buildFitTextSystemPrompt(320)
 * // => "…결과물 글자 수(공백 포함)는 320자 이하여야 한다…"
 */
const buildFitTextSystemPrompt = (targetChars: number): string => [
  "너는 신문 기사 편집자다.",
  "주어진 기사 원문에서 사실, 논조, 어투를 그대로 유지하면서 분량을 줄여라.",
  "요약이 아니라, 오버플로우된 만큼만 줄여서 배치 영역에 맞추는 것이다.",
  "다음 원칙을 반드시 지켜라.",
  `1. 결과물 글자 수(공백 포함)는 ${String(targetChars)}자 이하여야 한다. 이 제한을 절대 넘기지 마라.`,
  `2. ${String(targetChars)}자에 가까울수록 좋다. 너무 적게 줄여도 안 되고, 너무 많이 줄여도 안 된다.`,
  "3. 핵심 사실(누가, 언제, 어디서, 무엇을)은 유지한다.",
  "4. 인용구, 수치, 고유명사는 가능한 한 보존한다.",
  "5. 부연 설명, 수식어, 반복적 표현, 불필요한 접속사를 우선 제거하거나 축약한다.",
  "6. 원문의 어투(보도체, 해설체 등)를 변경하지 않고 그대로 유지한다.",
  "7. 한글 맞춤법과 문법을 정확히 지킨다.",
  "8. 줄바꿈과 문단바꿈은 엔터(개행) 1번만 사용한다. 빈 줄(엔터 2번)은 만들지 않는다.",
  "9. 기사 본문만 출력한다. 제목, 머리말, 마침 표시, 따옴표 등 부가 텍스트는 출력하지 않는다.",
].join(" ");

/**
 * 오버플로우 발생 단락의 원문과 렌더링 통계를 받아 AI로 압축 텍스트를 생성한다.
 *
 * @param dto - {@link FitTextRequest} (mediaUid, originalText, stats)
 * @returns {@link FitTextResponse} (content, model, usage)
 * @throws HttpError 400 if AI not configured for media
 * @throws HttpError 502 on provider call failure
 *
 * @example
 * const res = await service.fitText({
 *   mediaUid: "00000000-0000-4000-8000-000000000000",
 *   originalText: "오늘 서울에서 열린…",
 *   stats: { placed: { chars: 320, lines: 24 }, overflow: { hasOverflow: true, chars: 80, lines: 6 }, columnCount: 2 },
 * });
 * logger.log("compressed", { input: 400, output: res.content.length, target: 320 });
 */
export class EditorAiService {
  private readonly _client = new MediaAiChatClient();

  /**
   * 매체에 AI 설정이 활성화되어 있는지 확인한다.
   *
   * @param companyUid - 호출자의 회사 uid (JWT에서 추출)
   * @param mediaUid - 매체 고유 식별자
   * @returns `{ enabled: boolean }` — isUse, type !== 'NONE', apiKey, apiModel 모두 충족 시 true
   * @throws {HttpError} 404 if media not found, 403 if media belongs to another company
   *
   * @example
   * const { enabled } = await service.getAiStatus(companyUid, "00000000-0000-4000-8000-000000000000");
   * if (!enabled) return; // AI 토글 숨김
   */
  getAiStatus = async (companyUid: string, mediaUid: string): Promise<AiStatusResponse> => {
    await assertMediaOwnership(companyUid, mediaUid);
    const ai = await prisma.mediaAIInfo.findUnique({
      where: { mediaUid },
      select: { type: true, apiKey: true, apiModel: true, isUse: true },
    });
    const enabled = Boolean(
      ai && ai.isUse && ai.type !== "NONE" && ai.apiKey && ai.apiModel,
    );
    return { enabled };
  };

  /**
   * 오버플로우 발생 단락의 원문과 렌더링 통계를 받아 AI로 압축 텍스트를 생성한다.
   *
   * @param companyUid - 호출자의 회사 uid (JWT에서 추출)
   * @param dto - {@link FitTextRequest} (mediaUid, originalText, stats)
   * @returns {@link FitTextResponse} (content, model, usage)
   * @throws {HttpError} 404 if media not found, 403 if media belongs to another company
   * @throws {HttpError} 400 if AI not configured for media
   * @throws {HttpError} 502 on provider call failure
   *
   * @example
   * const res = await service.fitText(companyUid, {
   *   mediaUid: "00000000-0000-4000-8000-000000000000",
   *   originalText: "오늘 서울에서 열린…",
   *   stats: { placed: { chars: 320, lines: 24 }, overflow: { hasOverflow: true, chars: 80, lines: 6 }, columnCount: 2 },
   * });
   */
  fitText = async (companyUid: string, dto: FitTextRequest): Promise<FitTextResponse> => {
    const { mediaUid, originalText, stats } = dto;
    await assertMediaOwnership(companyUid, mediaUid);
    const targetChars = Math.max(1, Math.floor(stats.placed.chars * 0.99));

    const systemPrompt = buildFitTextSystemPrompt(targetChars);
    const userPrompt = [
      `원문 (${String(originalText.length)}자):`,
      originalText,
      "",
      `배치 통계: 컬럼 ${String(stats.columnCount)}단,`,
      `배치된 영역 ${String(stats.placed.chars)}자 / ${String(stats.placed.lines)}줄,`,
      `오버플로우 ${String(stats.overflow.chars)}자 / ${String(stats.overflow.lines)}줄.`,
      `목표: ${String(targetChars)}자 이하로 줄여라. ${String(targetChars)}자에 가까울수록 좋다.`,
    ].join("\n");

    logger.debug("fitText request", {
      mediaUid,
      originalChars: originalText.length,
      placedChars: stats.placed.chars,
      overflowChars: stats.overflow.chars,
      targetChars,
    });

    const messages = [{ role: "user", content: userPrompt } as const];

    const res = await this._client.chat(mediaUid, systemPrompt, [...messages], {
      temperature: 0.2,
    });

    logger.log("fitText done", {
      mediaUid,
      model: res.model,
      outputChars: res.content.length,
      targetChars,
    });

    return {
      content: res.content,
      model: res.model,
      usage: res.usage,
    };
  };
}