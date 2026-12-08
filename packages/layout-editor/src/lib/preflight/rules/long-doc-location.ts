import type { PreflightEvaluationContext } from '../preflight-types';

export type ResolvedPreflightLocation = {
  pageId: string | null;
  pageNumber: number | null;
  frameId: string | null;
};

/**
 * `ctx.frames`(그룹/표 셀 포함, 유효 페이지 번호 반영)에서 `textFrameId`의 위치 정보를 찾는다.
 */
export const findTextFrameLocationInContext = (
  ctx: PreflightEvaluationContext,
  textFrameId: string | undefined,
): ResolvedPreflightLocation => {
  if (!textFrameId) return { pageId: null, pageNumber: null, frameId: null };
  for (const entry of ctx.frames) {
    const ch = entry.frameData.children;
    if (ch && !Array.isArray(ch) && ch.type === 'text-frame' && ch.id === textFrameId) {
      return {
        pageId: entry.pageId || null,
        pageNumber: entry.pageNumber,
        frameId: entry.frameData.id ?? null,
      };
    }
  }
  return { pageId: null, pageNumber: null, frameId: null };
};

/**
 * 상호 참조 ID(`xrefId`)가 포함된 프레임의 위치 정보를 찾는다.
 * 단일 프레임 본문과 스레드 스토리(`ctx.storyByTextFrameId`)를 모두 검사한다.
 */
export const findCrossRefLocationInContext = (
  ctx: PreflightEvaluationContext,
  xrefId: string,
): ResolvedPreflightLocation => {
  for (const entry of ctx.frames) {
    const ch = entry.frameData.children;
    if (!ch || Array.isArray(ch) || ch.type !== 'text-frame') continue;
    const directHit =
      Array.isArray(ch.content) &&
      ch.content.some((item) => typeof item !== 'string' && item.crossReferenceId === xrefId);
    const story = ch.id ? ctx.storyByTextFrameId.get(ch.id) : undefined;
    const storyHit =
      !directHit &&
      story !== undefined &&
      Array.isArray(story.content) &&
      story.content.some((item) => typeof item !== 'string' && item.crossReferenceId === xrefId);

    if (directHit || storyHit) {
      return {
        pageId: entry.pageId || null,
        pageNumber: entry.pageNumber,
        frameId: entry.frameData.id ?? null,
      };
    }
  }
  return { pageId: null, pageNumber: null, frameId: null };
};
