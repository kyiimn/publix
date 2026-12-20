import { describe, expect, it } from 'vitest';
import type { DocumentData } from 'layout-element/react';
import { runPreflight } from '../preflight-runner';

type SingleTextStyle = {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  fontStyle?: 'normal' | 'italic';
};

const singleTextDoc = (content: string, textStyle?: SingleTextStyle): DocumentData => ({
  width: 200,
  height: 200,
  columns: 4,
  gap: 4,
  paragraphStyle: { lineGap: 1.2, lineGapMode: 'ratio' },
  textStyle: { fontSize: 3.5 },
  pages: [
    {
      id: 'p1',
      width: 200,
      height: 200,
      columns: 4,
      gap: 4,
      paragraphStyle: {},
      textStyle: {},
      children: [
        {
          type: 'frame',
          id: 'f1',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 100,
          height: 30,
          children: {
            type: 'text-frame',
            id: 'tf1',
            ...(textStyle !== undefined && { textStyle }),
            content,
          },
        },
      ],
    },
  ],
});

describe('TEXT_PREFLIGHT_RULES (8 rules)', () => {
  it('1. text-overset — detects standalone overset and threaded story tail overset without duplicating on intermediate frames', () => {
    const doc: DocumentData = {
      width: 200,
      height: 200,
      columns: 4,
      gap: 4,
      paragraphStyle: { lineGap: 1.5, lineGapMode: 'ratio' },
      textStyle: { fontSize: 10 },
      stories: [
        {
          id: 'story-1',
          textFrameIds: ['tf-head', 'tf-tail'],
          content: '가나다라마바사아자차카타파하 '.repeat(20),
        },
      ],
      pages: [
        {
          id: 'p1',
          width: 200,
          height: 200,
          columns: 4,
          gap: 4,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f-standalone',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 20,
              height: 10,
              children: {
                type: 'text-frame',
                id: 'tf-standalone',
                content: '단독 텍스트 프레임 넘침 테스트입니다. 글자가 매우 깁니다.',
              },
            },
            {
              type: 'frame',
              id: 'f-head',
              position: 'absolute',
              left: 10,
              top: 30,
              width: 30,
              height: 12,
              children: {
                type: 'text-frame',
                id: 'tf-head',
                content: '',
              },
            },
            {
              type: 'frame',
              id: 'f-tail',
              position: 'absolute',
              left: 10,
              top: 50,
              width: 30,
              height: 12,
              children: {
                type: 'text-frame',
                id: 'tf-tail',
                content: '',
              },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc, {
      enabledRuleIds: ['text-overset'],
    });
    const oversetIssues = report.issues.filter((i) => i.ruleId === 'text-overset');
    expect(oversetIssues).toHaveLength(2);
    expect(oversetIssues.map((i) => i.frameId).sort()).toEqual(['f-standalone', 'f-tail']);
  });

  it('2. text-clipped-pages-mode — detects outer trim clipping, seam/bleed-gutter clipping, and rotated clipping, while ignoring empty frame padding outside trim', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 4,
      gap: 0,
      spreadPages: 2,
      slotMode: 'positional',
      outputMode: 'pages',
      paragraphStyle: { lineGap: 1.2, lineGapMode: 'ratio' },
      textStyle: { fontSize: 5 },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 4,
          gap: 0,
          bleedRight: 3,
          bleedLeft: 3,
          paragraphStyle: {},
          textStyle: {},
          children: [
            // 케이스 A: 프레임 박스는 좌측 도련(-4mm)까지 나갔지만 paddingLeft: 10mm 덕분에 글자는 안전 영역(6mm~)에 위치 -> 오탐 없어야 함
            {
              type: 'frame',
              id: 'f-safe-padded',
              position: 'absolute',
              left: -4,
              top: 10,
              width: 60,
              height: 15,
              paddingLeft: 10,
              children: {
                type: 'text-frame',
                id: 'tf-safe-padded',
                content: '안전텍스트',
              },
            },
            // 케이스 B: 비걸침 프레임이 좌측 재단선(-3mm) 바깥 도련에 실제 글자를 배치 -> outerClippedCount > 0 검출
            {
              type: 'frame',
              id: 'f-outer-clipped',
              position: 'absolute',
              left: -3,
              top: 35,
              width: 50,
              height: 15,
              children: {
                type: 'text-frame',
                id: 'tf-outer-clipped',
                content: '도련잘림텍스트',
              },
            },
            // 케이스 C: 걸침(crossPage) 프레임이 1면(0..100)과 2면(106..206) 사이의 도련 거터(100..106) 및 경계를 가로질러 텍스트 배치 -> seamClippedCount > 0 검출
            {
              type: 'frame',
              id: 'f-seam-clipped',
              position: 'absolute',
              left: 80,
              top: 65,
              width: 20,
              height: 20,
              crossPage: {
                direction: 'next',
                destCount: 1,
                destWidthMm: 40,
              },
              children: {
                type: 'text-frame',
                id: 'tf-seam-clipped',
                content: '면경계와거터를가로지르는긴제목텍스트입니다',
              },
            },
            // 케이스 D: 회전(45도) 프레임으로 인해 회전 전에는 페이지 내부(left: 20, top: 2)이지만 회전 후 상단 재단선(0mm) 밖으로 글자가 삐져나감
            {
              type: 'frame',
              id: 'f-rotated-clipped',
              position: 'absolute',
              left: 20,
              top: 2,
              width: 40,
              height: 10,
              rotation: 45,
              children: {
                type: 'text-frame',
                id: 'tf-rotated-clipped',
                content: '회전잘림글자검출테스트',
              },
            },
          ],
        },
        {
          id: 'p2',
          pageNumber: 2,
          width: 100,
          height: 150,
          columns: 4,
          gap: 0,
          bleedLeft: 3,
          bleedRight: 3,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };

    const report = runPreflight(doc, {
      enabledRuleIds: ['text-clipped-pages-mode'],
    });

    const byFrame = new Map(report.issues.map((i) => [i.frameId, i]));
    // 케이스 A: 패딩만 나간 프레임은 검출되지 않아야 함
    expect(byFrame.has('f-safe-padded')).toBe(false);

    // 케이스 B: 외곽 도련 잘림 검출
    const outerIssue = byFrame.get('f-outer-clipped');
    expect(outerIssue).toBeDefined();
    expect(Number(outerIssue?.details?.outerClippedCount)).toBeGreaterThan(0);

    // 케이스 C: 면 간 거터/경계 잘림 검출
    const seamIssue = byFrame.get('f-seam-clipped');
    expect(seamIssue).toBeDefined();
    expect(Number(seamIssue?.details?.seamClippedCount)).toBeGreaterThan(0);

    // 케이스 D: 회전으로 인한 재단선 바깥 글자 잘림 검출
    const rotatedIssue = byFrame.get('f-rotated-clipped');
    expect(rotatedIssue).toBeDefined();
    expect(Number(rotatedIssue?.details?.outerClippedCount)).toBeGreaterThan(0);
  });

  it('3. text-clipped-spreads-mode — allows crossing internal fold seam in spreads mode but flags outer spread trim clipping', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 4,
      gap: 0,
      spreadPages: 2,
      slotMode: 'positional',
      outputMode: 'spreads',
      paragraphStyle: { lineGap: 1.2, lineGapMode: 'ratio' },
      textStyle: { fontSize: 5 },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 4,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            // 내부 접힘선(x=100)을 가로지르는 걸침 프레임 -> spreads 모드에서는 정상(0건)
            {
              type: 'frame',
              id: 'f-spread-seam-ok',
              position: 'absolute',
              left: 80,
              top: 20,
              width: 20,
              height: 20,
              crossPage: {
                direction: 'next',
                destCount: 1,
                destWidthMm: 40,
              },
              children: {
                type: 'text-frame',
                id: 'tf-spread-seam-ok',
                content: '스프레드접힘선을가로지르는정상텍스트',
              },
            },
            // 스프레드 좌측 외곽(-3mm) 밖으로 나간 프레임 -> spreads 모드에서도 외곽 잘림 오류
            {
              type: 'frame',
              id: 'f-spread-outer-cut',
              position: 'absolute',
              left: -3,
              top: 60,
              width: 50,
              height: 20,
              children: {
                type: 'text-frame',
                id: 'tf-spread-outer-cut',
                content: '외곽잘림텍스트',
              },
            },
          ],
        },
        {
          id: 'p2',
          pageNumber: 2,
          width: 100,
          height: 150,
          columns: 4,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };

    const report = runPreflight(doc, {
      enabledRuleIds: ['text-clipped-spreads-mode'],
    });
    expect(report.issues.map((i) => i.frameId)).toEqual(['f-spread-outer-cut']);
  });

  it('4..8. detects missing font, faux bold/italic, small font size, unresolved variable, and empty text frame', () => {
    const doc: DocumentData = {
      width: 200,
      height: 200,
      columns: 4,
      gap: 4,
      paragraphStyle: { lineGap: 1.2, lineGapMode: 'ratio' },
      textStyle: { fontSize: 3.5, fontFamily: 'RegisteredFont' },
      pages: [
        {
          id: 'p1',
          width: 200,
          height: 200,
          columns: 4,
          gap: 4,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f-font-faux-small-var',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 120,
              height: 30,
              children: {
                type: 'text-frame',
                id: 'tf-1',
                textStyle: {
                  fontFamily: 'UnknownFont',
                  fontSize: 1.2, // ~3.4pt < 5pt
                  fontWeight: 700,
                  fontStyle: 'italic',
                },
                content: '작은글자 {{unknownVar}} {{sectionName}}',
              },
            },
            {
              type: 'frame',
              id: 'f-empty-text',
              position: 'absolute',
              left: 10,
              top: 60,
              width: 50,
              height: 20,
              children: {
                type: 'text-frame',
                id: 'tf-empty',
                content: '   ',
              },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc, {
      profileId: 'dtp',
      registeredFontFamilies: ['RegisteredFont'],
      enabledRuleIds: [
        'text-missing-font',
        'text-faux-bold-italic',
        'text-small-font-size',
        'text-unresolved-variable',
        'text-empty-frame',
      ],
    });

    const ruleIds = new Set(report.issues.map((i) => i.ruleId));
    expect(ruleIds.has('text-missing-font')).toBe(true);
    expect(ruleIds.has('text-faux-bold-italic')).toBe(true);
    expect(ruleIds.has('text-small-font-size')).toBe(true);
    expect(ruleIds.has('text-unresolved-variable')).toBe(true);
    expect(ruleIds.has('text-empty-frame')).toBe(true);
  });

  it('7. text-unresolved-variable — 스레드 스토리 본문에만 남은 빈 {{sectionName}}을 검출한다', () => {
    const doc: DocumentData = {
      width: 200,
      height: 200,
      columns: 4,
      gap: 4,
      paragraphStyle: { lineGap: 1.2, lineGapMode: 'ratio' },
      textStyle: { fontSize: 3.5 },
      stories: [
        {
          id: 's-var',
          textFrameIds: ['tf-head', 'tf-tail'],
          content: '본문 {{sectionName}}',
        },
      ],
      pages: [
        {
          id: 'p1',
          width: 200,
          height: 200,
          columns: 4,
          gap: 4,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f-head',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 60,
              height: 12,
              children: {
                type: 'text-frame',
                id: 'tf-head',
                content: '',
              },
            },
            {
              type: 'frame',
              id: 'f-tail',
              position: 'absolute',
              left: 10,
              top: 40,
              width: 60,
              height: 12,
              children: {
                type: 'text-frame',
                id: 'tf-tail',
                content: '',
              },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['text-unresolved-variable'],
    });

    const varIssues = report.issues.filter((i) => i.ruleId === 'text-unresolved-variable');
    // tail 프레임은 children.content가 비어 있어도 story.content에서 빈 sectionName 변수를 검출해야 한다.
    expect(
      varIssues.some((i) => i.frameId === 'f-tail' && i.details?.emptySectionVariable === true),
    ).toBe(true);
  });

  it('4. text-missing-font 음성 — 등록된 폰트는 검출하지 않는다', () => {
    const report = runPreflight(singleTextDoc('본문 텍스트', { fontFamily: 'RegisteredFont' }), {
      profileId: 'dtp',
      registeredFontFamilies: ['RegisteredFont'],
      enabledRuleIds: ['text-missing-font'],
    });
    expect(report.issues.filter((i) => i.ruleId === 'text-missing-font')).toHaveLength(0);
  });

  it('5. text-faux-bold-italic 음성 — 정상 굵기(400)/기울기(normal)는 검출하지 않는다', () => {
    const report = runPreflight(
      singleTextDoc('본문 텍스트', { fontWeight: 400, fontStyle: 'normal' }),
      { profileId: 'dtp', enabledRuleIds: ['text-faux-bold-italic'] },
    );
    expect(report.issues.filter((i) => i.ruleId === 'text-faux-bold-italic')).toHaveLength(0);
  });

  it('6. text-small-font-size 음성 — 최소 기준 이상 글자 크기는 검출하지 않는다', () => {
    const report = runPreflight(singleTextDoc('본문 텍스트', { fontSize: 6 }), {
      profileId: 'dtp',
      enabledRuleIds: ['text-small-font-size'],
    });
    expect(report.issues.filter((i) => i.ruleId === 'text-small-font-size')).toHaveLength(0);
  });

  it('7. text-unresolved-variable 음성 — 변수 토큰이 없는 일반 텍스트는 검출하지 않는다', () => {
    const report = runPreflight(singleTextDoc('일반 텍스트'), {
      profileId: 'dtp',
      enabledRuleIds: ['text-unresolved-variable'],
    });
    expect(report.issues.filter((i) => i.ruleId === 'text-unresolved-variable')).toHaveLength(0);
  });

  it('8. text-empty-frame 음성 — 내용이 있는 텍스트 프레임은 검출하지 않는다', () => {
    const report = runPreflight(singleTextDoc('내용이 있는 텍스트'), {
      profileId: 'dtp',
      enabledRuleIds: ['text-empty-frame'],
    });
    expect(report.issues.filter((i) => i.ruleId === 'text-empty-frame')).toHaveLength(0);
  });
});
