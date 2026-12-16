import type { DocumentData, FrameData } from 'layout-element/react';
import { extractPlainParagraphText, splitInlineContentIntoBlocks } from 'layout-element/react';

/**
 * 포커스된 프레임이 "비어 있고 스토리 할당이 없는" 프레임일 때만 배치 대상으로
 * 사용한다 — 본문 문단이 남아 있는 프레임이 파생 스토리(목차/색인)에 흡수되지 않게 하는 게이트다.
 * 그 외에는 대상을 생략해 EditManager가 Place Gun 배치를 장전하게 둔다.
 */
export const resolvePlacedTargetFrameId = (
  pageData: DocumentData | undefined,
  focusedFrameId: string | undefined,
): string | undefined => {
  if (focusedFrameId === undefined || pageData === undefined) return undefined;
  const claimedByStory = (pageData.stories ?? []).some((s) => s.textFrameIds?.includes(focusedFrameId));
  if (claimedByStory) return undefined;
  const hasPlainContent = (frames: readonly FrameData[]): boolean =>
    frames.some((frame) => {
      const ch = frame.children;
      if (ch === undefined) return false;
      if (Array.isArray(ch)) return hasPlainContent(ch);
      if (ch.type === 'text-frame') {
        return ch.id === focusedFrameId && splitInlineContentIntoBlocks(ch.content).some(
          (block) => extractPlainParagraphText(block).trim().length > 0,
        );
      }
      if (ch.type === 'table') {
        return (ch.children ?? []).some((row) =>
          (row.children ?? []).some((cell) => cell.children !== undefined && hasPlainContent(cell.children)),
        );
      }
      return false;
    });
  const onPage = (pageData.pages ?? []).some((p) => p.children !== undefined && hasPlainContent(p.children));
  return onPage ? undefined : focusedFrameId;
};
