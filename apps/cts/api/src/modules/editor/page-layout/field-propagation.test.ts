import { describe, expect, it } from "vitest";
import { normalizeDocumentData, setDocumentChildren, lockAllChildren } from "layout-element/engine";
import type { DocumentData, FrameData } from "layout-element/engine";

/**
 * bleed·outputMode 필드 전파 회귀 테스트 (S12).
 *
 * `buildPreview`(initial-layout-builder.ts)는 Prisma 저장소를 읽으므로 여기서는
 * **DB 없이 그 조립 체인을 단위 검증**한다. `buildPreview`가 수행하는
 * `normalizeDocumentData(JSON.parse(...))` → `removeAdFrames` →
 * `setDocumentChildren(pageDoc, lockAllChildren(cleanedChildren))` 중 신규
 * 필드를 보존해야 하는 지점(`normalizeDocumentData` 스프레드 + `setDocumentChildren`
 * `{ ...doc }` 스프레드)을 동일 순서로 호출해, 저장된 bleed·outputMode가
 * print JSON까지 소실되지 않음을 고정한다 (packages/layout-element/docs/ENGINE.md §18).
 */

const STYLE = { paragraphStyle: {}, textStyle: {} };

const buildDocumentWithBleedAndMode = (): DocumentData => ({
  width: 257,
  height: 370,
  columns: 6,
  gap: 3,
  ...STYLE,
  outputMode: "spreads",
  bleedTop: 3,
  bleedLeft: 3,
  pages: [{
    width: 257, height: 370, columns: 6, gap: 3,
    ...STYLE,
    bleedTop: 3, bleedRight: 3, bleedBottom: 3, bleedLeft: 3,
    children: [],
  }],
});

describe("bleed·outputMode 필드 전파 (S12)", () => {
  it("normalizeDocumentData가 문서 bleed·outputMode를 보존한다", () => {
    const doc = normalizeDocumentData(buildDocumentWithBleedAndMode());
    expect(doc.outputMode).toBe("spreads");
    expect(doc.bleedTop).toBe(3);
    expect(doc.bleedLeft).toBe(3);
  });

  it("setDocumentChildren이 children 교체 후에도 bleed·outputMode를 보존한다", () => {
    const doc = normalizeDocumentData(buildDocumentWithBleedAndMode());
    const child: FrameData = { type: "frame", id: "f1", left: 0, top: 0, width: 1, height: 1 };
    const merged = setDocumentChildren(doc, [child]);
    expect(merged.outputMode).toBe("spreads");
    expect(merged.bleedTop).toBe(3);
    expect(merged.pages?.[0]?.bleedTop).toBe(3);
    expect(merged.pages?.[0]?.children).toEqual([child]);
  });

  it("buildPreview 조립 체인(정규화→lock→children 교체)이 bleed·outputMode를 보존한다", () => {
    // buildPreview의 필드 보존 지점을 DB 없이 동일 순서로 재현.
    const raw = buildDocumentWithBleedAndMode();
    const pageDoc = normalizeDocumentData(raw);
    const pageChildren = pageDoc.pages?.[0]?.children ?? [];
    const merged = setDocumentChildren(pageDoc, lockAllChildren(pageChildren));
    expect(merged.outputMode).toBe("spreads");
    expect(merged.bleedTop).toBe(3);
    expect(merged.bleedLeft).toBe(3);
    expect(merged.pages?.[0]?.bleedTop).toBe(3);
    expect(merged.pages?.[0]?.bleedRight).toBe(3);
  });

  it("bleed 미사용 문서는 출력 모드·bleed 키가 없어 직렬화에 영향을 주지 않는다", () => {
    const doc = normalizeDocumentData({
      width: 257, height: 370, columns: 6, gap: 3, ...STYLE,
      pages: [{ width: 257, height: 370, columns: 6, gap: 3, ...STYLE, children: [] }],
    });
    expect("outputMode" in doc).toBe(false);
    expect("bleedTop" in doc).toBe(false);
  });
});
