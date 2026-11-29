import { describe, expect, it } from 'vitest';
import type { DocumentData, FrameData, MasterPageData, PageData } from 'layout-element/react';
import { runPreflight } from '../preflight-runner';

const K100 = { c: 0, m: 0, y: 0, k: 255 };

const makeDoc = (
  frames: FrameData[],
  pageExtra: Partial<PageData> = {},
  docExtra: Partial<DocumentData> = {},
): DocumentData => ({
  width: 100,
  height: 150,
  columns: 4,
  gap: 4,
  paragraphStyle: { lineGap: 1.2, lineGapMode: 'ratio' },
  textStyle: { fontSize: 4, color: 'K100' },
  colors: { K100 },
  pages: [
    {
      id: 'p1',
      width: 100,
      height: 150,
      columns: 4,
      gap: 4,
      paragraphStyle: {},
      textStyle: {},
      children: frames,
      ...pageExtra,
    },
  ],
  ...docExtra,
});

const makeMultiPageDoc = (pages: DocumentData['pages']): DocumentData => ({
  width: 200,
  height: 280,
  columns: 4,
  gap: 4,
  paragraphStyle: {},
  textStyle: {},
  pages,
});

describe('layout-insufficient-bleed / safe-margin / pasteboard / hidden-locked', () => {
  it('20..22. 도련 미달·안전 여백 침범·대지 이탈 객체를 검출한다', () => {
    const doc = makeDoc(
      [
        // 20. 도련 미달: 좌측 재단선(0)에 닿았으나 -3mm 도련까지 연장되지 않은 배경 프레임
        {
          type: 'frame',
          id: 'f-short-bleed',
          position: 'absolute',
          left: 0,
          top: 20,
          width: 40,
          height: 30,
          backgroundColor: 'K100',
        },
        // 정상 도련 연장 프레임 (-3mm까지 연장) -> 통과해야 함
        {
          type: 'frame',
          id: 'f-full-bleed',
          position: 'absolute',
          left: -3,
          top: 60,
          width: 40,
          height: 30,
          backgroundColor: 'K100',
        },
        // 21. 안전 여백 침범: TrimBox(0..100) 내부에 있으나 좌측 여백(10mm) 바깥(left: 1mm)에 위치한 본문 텍스트
        {
          type: 'frame',
          id: 'f-unsafe-margin',
          position: 'absolute',
          left: 1,
          top: 20,
          width: 50,
          height: 15,
          children: {
            type: 'text-frame',
            id: 'tf-unsafe',
            content: '안전여백침범텍스트',
          },
        },
        // 22. 대지(Pasteboard) 완전 이탈 객체 (left: 120 > width 100 + bleed 3)
        {
          type: 'frame',
          id: 'f-pasteboard',
          position: 'absolute',
          left: 120,
          top: 20,
          width: 30,
          height: 20,
          backgroundColor: 'K100',
        },
        // 23. 숨김 프레임
        {
          type: 'frame',
          id: 'f-hidden',
          position: 'absolute',
          left: 20,
          top: 100,
          width: 30,
          height: 20,
          visible: false,
        },
      ],
      {
        paddingTop: 10,
        paddingRight: 10,
        paddingBottom: 10,
        paddingLeft: 10,
        bleedTop: 3,
        bleedRight: 3,
        bleedBottom: 3,
        bleedLeft: 3,
      },
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: [
        'layout-insufficient-bleed',
        'layout-safe-margin-violation',
        'layout-pasteboard-object',
        'layout-hidden-or-locked-unfinished',
      ],
    });

    const bleedIssues = report.issues.filter((i) => i.ruleId === 'layout-insufficient-bleed');
    expect(bleedIssues.map((i) => i.frameId)).toEqual(['f-short-bleed']);

    const marginIssues = report.issues.filter((i) => i.ruleId === 'layout-safe-margin-violation');
    expect(marginIssues.map((i) => i.frameId)).toEqual(['f-unsafe-margin']);

    const pasteboardIssues = report.issues.filter((i) => i.ruleId === 'layout-pasteboard-object');
    expect(pasteboardIssues.map((i) => i.frameId)).toEqual(['f-pasteboard']);

    const hiddenIssues = report.issues.filter(
      (i) => i.ruleId === 'layout-hidden-or-locked-unfinished',
    );
    expect(hiddenIssues.map((i) => i.frameId)).toEqual(['f-hidden']);
  });

  it('23. 잠금(lock)된 빈 프레임을 locked-empty로 안내한다', () => {
    const doc = makeDoc([
      {
        type: 'frame',
        id: 'f-locked-empty',
        position: 'absolute',
        left: 20,
        top: 20,
        width: 30,
        height: 20,
        lock: true,
      },
    ]);

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['layout-hidden-or-locked-unfinished'],
    });

    const lockedIssues = report.issues.filter(
      (i) => i.ruleId === 'layout-hidden-or-locked-unfinished' && i.details?.kind === 'locked-empty',
    );
    expect(lockedIssues.map((i) => i.frameId)).toEqual(['f-locked-empty']);
  });

  it('21. 안전 여백 — 접힘(inner) 우측 변의 paddingRight도 검사한다', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 4,
      gap: 4,
      spreadPages: 2,
      pageStart: 'left',
      paragraphStyle: { lineGap: 1.2, lineGapMode: 'ratio' },
      textStyle: { fontSize: 4, color: 'K100' },
      colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 4,
          gap: 4,
          paddingRight: 15,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f-right-inner',
              position: 'absolute',
              left: 60,
              top: 10,
              width: 40,
              height: 20,
              children: {
                type: 'text-frame',
                id: 'tf-right-inner',
                content: '우측여백침범우측여백침범우측여백침범우측여백침범우측여백침범우측여백침범',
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
          gap: 4,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['layout-safe-margin-violation'],
    });

    const marginIssues = report.issues.filter((i) => i.ruleId === 'layout-safe-margin-violation');
    expect(
      marginIssues.some(
        (i) => i.frameId === 'f-right-inner' && String(i.details?.violatedSides).includes('우측'),
      ),
    ).toBe(true);
  });
});

describe('layout-newspaper-column-grid-mismatch', () => {
  it('24. absolute 단 경계 미정렬·static 세로 범위 초과·textWrapMode none 광고 겹침을 검출한다', () => {
    const doc = makeDoc(
      [
        // absolute 프레임 단 경계 미정렬
        {
          type: 'frame',
          id: 'f-off-grid',
          position: 'absolute',
          left: 17,
          top: 20,
          width: 45,
          height: 40,
        },
        // 광고 프레임
        {
          type: 'frame',
          id: 'f-ad',
          role: 'ad',
          position: 'absolute',
          left: 0,
          top: 0,
          width: 60,
          height: 30,
        },
        // textWrapMode none 텍스트 프레임(광고와 겹침) -> 검출
        {
          type: 'frame',
          id: 'f-no-wrap',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 50,
          height: 25,
          children: {
            type: 'text-frame',
            id: 'tf-no-wrap',
            textWrapMode: 'none',
            content: '회피없음',
          },
        },
        // 일반 회피 텍스트 프레임(광고와 겹침) -> 오탐 아님
        {
          type: 'frame',
          id: 'f-wrap',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 50,
          height: 25,
          children: {
            type: 'text-frame',
            id: 'tf-wrap',
            content: '회피함',
          },
        },
        // static 세로 라인 범위 초과
        {
          type: 'frame',
          id: 'f-tall',
          position: 'static',
          left: 0,
          top: 0,
          width: 4,
          height: 1000,
        },
      ],
      {
        width: 200,
        height: 300,
        paddingLeft: 10,
        paddingRight: 10,
        paddingTop: 10,
        paddingBottom: 10,
      },
    );

    const report = runPreflight(doc, {
      profileId: 'newspaper',
      enabledRuleIds: ['layout-newspaper-column-grid-mismatch'],
    });

    const reasons = report.issues.map((i) => ({ frameId: i.frameId, reason: i.details?.reason }));
    expect(reasons).toContainEqual({ frameId: 'f-off-grid', reason: 'absolute-off-column-grid' });
    expect(reasons).toContainEqual({ frameId: 'f-tall', reason: 'static-line-out-of-bounds' });
    expect(reasons).toContainEqual({ frameId: 'f-no-wrap', reason: 'ad-frame-overlap' });
    expect(reasons.some((r) => r.frameId === 'f-wrap' && r.reason === 'ad-frame-overlap')).toBe(false);
  });
});

describe('ref-dangling-style / ref-dangling-master', () => {
  it('25. 깨진 스타일 참조와 순환 상속을 검출한다', () => {
    const doc = makeDoc(
      [
        {
          type: 'frame',
          id: 'f-dangling-style',
          position: 'static',
          left: 0,
          top: 0,
          width: 2,
          height: 4,
          children: {
            type: 'text-frame',
            id: 'tf-dangling',
            styleName: 'DeletedParagraphStyle',
            content: [
              {
                content: '깨진 문자 스타일',
                characterStyleName: 'DeletedCharStyle',
              },
            ],
          },
        },
      ],
      {},
      {
        styles: [
          { name: 'CycleA', type: 'paragraph', basedOn: 'CycleB', paragraphStyle: {}, textStyle: {} },
          { name: 'CycleB', type: 'paragraph', basedOn: 'CycleA', paragraphStyle: {}, textStyle: {} },
        ],
      },
    );

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['ref-dangling-style'],
    });

    const dangling = report.issues.filter(
      (i) => i.ruleId === 'ref-dangling-style' && i.frameId === 'f-dangling-style',
    );
    expect(dangling.length).toBeGreaterThan(0);

    const cycleIssues = report.issues.filter((i) => i.id.includes(':cycle:'));
    expect(cycleIssues.length).toBeGreaterThan(0);
  });

  it('26. 깨진 마스터 참조와 순환 상속을 검출한다', () => {
    const masters: MasterPageData[] = [
      { id: 'm1', prefix: 'A', name: '마스터A', basedOnMasterId: 'm2', pages: [] },
      { id: 'm2', prefix: 'B', name: '마스터B', basedOnMasterId: 'm1', pages: [] },
    ];
    const doc = makeMultiPageDoc([
      {
        id: 'p1',
        pageNumber: 1,
        width: 200,
        height: 280,
        columns: 4,
        gap: 4,
        masterId: 'missing-page-master',
        paragraphStyle: {},
        textStyle: {},
        children: [],
      },
    ]);

    const docWithMasters: DocumentData = { ...doc, masters };

    const report = runPreflight(docWithMasters, {
      profileId: 'dtp',
      enabledRuleIds: ['ref-dangling-master'],
    });

    const cycleIssues = report.issues.filter((i) => i.id.includes(':cycle:'));
    expect(cycleIssues.length).toBeGreaterThan(0);

    const pageMasterIssues = report.issues.filter(
      (i) => i.details?.missingMasterId === 'missing-page-master',
    );
    expect(pageMasterIssues.length).toBeGreaterThan(0);
  });
});

describe('doc-mixed-page-sizes / doc-page-number-anomaly', () => {
  it('27. 페이지 규격 혼재를 안내한다', () => {
    const doc = makeMultiPageDoc([
      {
        id: 'p1',
        width: 200,
        height: 280,
        columns: 4,
        gap: 4,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      },
      {
        id: 'p2',
        width: 210,
        height: 297,
        columns: 4,
        gap: 4,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      },
    ]);

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['doc-mixed-page-sizes'],
    });

    const mixed = report.issues.filter((i) => i.ruleId === 'doc-mixed-page-sizes');
    expect(mixed.map((i) => i.pageId)).toEqual(['p2']);
  });

  it('28. 페이지 번호 누락(Gap)을 검출한다', () => {
    const doc = makeMultiPageDoc([
      {
        id: 'p1',
        pageNumber: 1,
        width: 200,
        height: 280,
        columns: 4,
        gap: 4,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      },
      {
        id: 'p2',
        pageNumber: 5,
        width: 200,
        height: 280,
        columns: 4,
        gap: 4,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      },
    ]);

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['doc-page-number-anomaly'],
    });

    const gaps = report.issues.filter(
      (i) => i.ruleId === 'doc-page-number-anomaly' && i.details?.anomalyKind === 'gap',
    );
    expect(gaps.length).toBeGreaterThan(0);
  });

  it('28. 페이지 번호 중복을 검출한다', () => {
    const doc = makeMultiPageDoc([
      {
        id: 'p1',
        pageNumber: 3,
        width: 200,
        height: 280,
        columns: 4,
        gap: 4,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      },
      {
        id: 'p2',
        pageNumber: 3,
        width: 200,
        height: 280,
        columns: 4,
        gap: 4,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      },
    ]);

    const report = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: ['doc-page-number-anomaly'],
    });

    const duplicates = report.issues.filter(
      (i) => i.ruleId === 'doc-page-number-anomaly' && i.details?.anomalyKind === 'duplicate',
    );
    expect(duplicates.length).toBeGreaterThan(0);
    expect(duplicates[0]?.details?.pageNumber).toBe(3);
  });
});
