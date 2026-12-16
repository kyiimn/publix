import { describe, expect, it } from 'vitest';
import {
  ColorRegistryEngineImpl,
  DEFAULT_FOOTNOTE_OPTIONS,
  DocumentEngine,
  FontLoaderEngineImpl,
  INLINE_MARKER_SENTINEL,
  PageEngine,
  type DocumentData,
  type TableData,
} from 'layout-element/react';
import { runPreflight } from '../preflight-runner';

describe('long-document preflight rules', () => {
  it('detects cross-ref-unresolved and cross-ref-out-of-date with frame/page location', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      textAnchors: [{ id: 'anc-1', name: 'Target' }],
      crossReferences: [
        {
          id: 'xr-missing',
          destinationType: 'textAnchor',
          targetAnchorId: 'anc-deleted',
          formatId: 'preset-full-para',
          lastResolvedText: 'Old',
        },
        {
          id: 'xr-stale',
          destinationType: 'textAnchor',
          targetAnchorId: 'anc-1',
          formatId: 'preset-page-num',
          lastResolvedText: '99',
        },
      ],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f1',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: {
                type: 'text-frame',
                id: 'tf1',
                content: [
                  { content: INLINE_MARKER_SENTINEL, crossReferenceId: 'xr-missing' },
                  { content: INLINE_MARKER_SENTINEL, crossReferenceId: 'xr-stale' },
                  { content: INLINE_MARKER_SENTINEL, textAnchorId: 'anc-1' },
                  '목표 본문',
                ],
              },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc);
    const unresolved = report.issues.find((i) => i.ruleId === 'cross-ref-unresolved');
    const outOfDate = report.issues.find((i) => i.ruleId === 'cross-ref-out-of-date');
    expect(unresolved).toBeDefined();
    expect(unresolved?.pageId).toBe('p1');
    expect(unresolved?.frameId).toBe('f1');
    expect(outOfDate).toBeDefined();
    expect(outOfDate?.pageId).toBe('p1');
    expect(outOfDate?.frameId).toBe('f1');
  });

  it('detects toc-out-of-date when headings change after TOC generation', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      tocStyles: [
        {
          id: 'toc-s1',
          name: '기본 목차',
          title: '목차',
          entries: [{ sourceStyleName: 'H1', level: 1, pageNumberPosition: 'after', betweenEntryAndNumber: '\t', sortAlphabetically: false }],
          createPdfBookmarks: true,
        },
      ],
      tocInstances: [
        {
          id: 'toc-i1',
          tocStyleId: 'toc-s1',
          storyId: 's-toc',
          sourceHash: 'outdated-hash',
        },
      ],
      stories: [
        {
          id: 's-toc',
          role: 'toc',
          textFrameIds: ['tf-toc'],
          content: ['목차\n구제목\t1'],
        },
      ],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f-toc',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: { type: 'text-frame', id: 'tf-toc' },
            },
            {
              type: 'frame',
              id: 'f-body',
              position: 'absolute',
              left: 10,
              top: 60,
              width: 80,
              height: 40,
              children: { type: 'text-frame', id: 'tf-body', styleName: 'H1', content: ['새 제목'] },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc);
    const issue = report.issues.find((i) => i.ruleId === 'toc-out-of-date');
    expect(issue).toBeDefined();
    expect(issue?.pageId).toBe('p1');
    expect(issue?.frameId).toBe('f-toc');
  });

  it('detects toc-style-missing when the TOC style definition is deleted', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      tocStyles: [],
      tocInstances: [
        { id: 'toc-i1', tocStyleId: 'toc-gone', storyId: 's-toc', sourceHash: 'hash' },
      ],
      stories: [
        { id: 's-toc', role: 'toc', textFrameIds: ['tf-toc'], content: ['목차\n항목\t1'] },
      ],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f-toc',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: { type: 'text-frame', id: 'tf-toc' },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc);
    const issue = report.issues.find((i) => i.ruleId === 'toc-style-missing');
    expect(issue).toBeDefined();
    expect(issue?.pageId).toBe('p1');
    expect(issue?.frameId).toBe('f-toc');
  });

  it('does not emit toc-style-missing when the referenced TOC style is present', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      tocStyles: [
        {
          id: 'toc-s1',
          name: '기본 목차',
          title: '목차',
          entries: [{ sourceStyleName: 'H1', level: 1, pageNumberPosition: 'after', betweenEntryAndNumber: '\t', sortAlphabetically: false }],
          createPdfBookmarks: true,
        },
      ],
      tocInstances: [
        { id: 'toc-i1', tocStyleId: 'toc-s1', storyId: 's-toc', sourceHash: 'hash' },
      ],
      stories: [
        { id: 's-toc', role: 'toc', textFrameIds: ['tf-toc'], content: ['목차\n항목\t1'] },
      ],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f-toc',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: { type: 'text-frame', id: 'tf-toc' },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc);
    expect(report.issues.filter((i) => i.ruleId === 'toc-style-missing')).toHaveLength(0);
  });

  it('emits toc-style-missing with null location fallback when story has no mounted frame', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      tocStyles: [],
      tocInstances: [
        { id: 'toc-i1', tocStyleId: 'toc-gone', storyId: 's-toc', sourceHash: 'hash' },
      ],
      stories: [
        { id: 's-toc', role: 'toc', textFrameIds: [], content: ['목차'] },
      ],
      pages: [],
    };

    const report = runPreflight(doc);
    const issue = report.issues.find((i) => i.ruleId === 'toc-style-missing');
    expect(issue).toBeDefined();
    expect(issue?.pageId).toBeNull();
    expect(issue?.pageNumber).toBeNull();
    expect(issue?.frameId).toBeNull();
  });

  it('detects index-out-of-date when markers change after index generation', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      indexTopics: [{ id: 'top-1', levels: ['항목'] }],
      indexMarkers: [{ id: 'mk-1', topicId: 'top-1', pageRangeType: 'currentPage' }],
      indexOptions: { title: '색인', format: 'nested', includeSectionHeadings: true },
      stories: [
        {
          id: 's-idx',
          role: 'index',
          textFrameIds: ['tf-idx'],
          content: ['색인'],
        },
      ],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f-idx',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: { type: 'text-frame', id: 'tf-idx' },
            },
            {
              type: 'frame',
              id: 'f-body',
              position: 'absolute',
              left: 10,
              top: 60,
              width: 80,
              height: 40,
              children: {
                type: 'text-frame',
                id: 'tf-body',
                content: ['본문', { content: INLINE_MARKER_SENTINEL, indexMarkerIds: ['mk-1'] }],
              },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc);
    const issue = report.issues.find((i) => i.ruleId === 'index-out-of-date');
    expect(issue).toBeDefined();
    expect(issue?.pageId).toBe('p1');
    expect(issue?.frameId).toBe('f-idx');
  });

  it('detects index-out-of-date across multiple index stories (replaceExisting: false)', () => {
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      indexTopics: [{ id: 'top-1', levels: ['항목'] }],
      indexMarkers: [{ id: 'mk-1', topicId: 'top-1', pageRangeType: 'currentPage' }],
      indexOptions: { title: '색인', format: 'nested', includeSectionHeadings: true, replaceExisting: false },
      stories: [
        { id: 's-idx-1', role: 'index', textFrameIds: ['tf-idx-1'], content: ['색인'] },
        { id: 's-idx-2', role: 'index', textFrameIds: ['tf-idx-2'], content: ['색인'] },
      ],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            { type: 'frame', id: 'f-idx-1', position: 'absolute', left: 10, top: 10, width: 40, height: 30, children: { type: 'text-frame', id: 'tf-idx-1' } },
            { type: 'frame', id: 'f-idx-2', position: 'absolute', left: 55, top: 10, width: 40, height: 30, children: { type: 'text-frame', id: 'tf-idx-2' } },
            {
              type: 'frame',
              id: 'f-body',
              position: 'absolute',
              left: 10,
              top: 60,
              width: 80,
              height: 40,
              children: {
                type: 'text-frame',
                id: 'tf-body',
                content: ['본문', { content: INLINE_MARKER_SENTINEL, indexMarkerIds: ['mk-1'] }],
              },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc);
    const indexIssues = report.issues.filter((i) => i.ruleId === 'index-out-of-date');
    expect(indexIssues.length).toBe(2);
    expect(indexIssues.map((i) => i.frameId)).toEqual(['f-idx-1', 'f-idx-2']);
  });

  it('detects footnote-overset for dangling footnote tokens and carryOverOut', () => {
    const docDangling: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      footnotes: [],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f1',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: {
                type: 'text-frame',
                id: 'tf1',
                content: ['본문', { content: INLINE_MARKER_SENTINEL, footnoteId: 'fn-missing' }],
              },
            },
          ],
        },
      ],
    };

    const report1 = runPreflight(docDangling);
    expect(report1.issues.some((i) => i.ruleId === 'footnote-overset')).toBe(true);

    // CarryOverOut test via DocumentEngine: tiny frame with tall footnote triggers carryOverOut
    const docCarry: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.4 },
      textStyle: { fontSize: 4 },
      footnoteOptions: { ...DEFAULT_FOOTNOTE_OPTIONS, allowSplitFootnotes: true },
      footnotes: [
        {
          id: 'fn-tall',
          content: [Array.from({ length: 20 }, (_, idx) => `줄${idx + 1}`).join('\n')],
        },
      ],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.4 },
          textStyle: { fontSize: 4 },
          children: [
            {
              type: 'frame',
              id: 'f-short',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 18,
              children: {
                type: 'text-frame',
                id: 'tf-short',
                content: ['본문', { content: INLINE_MARKER_SENTINEL, footnoteId: 'fn-tall' }],
              },
            },
          ],
        },
      ],
    };
    const fl = FontLoaderEngineImpl.create();
    const cr = ColorRegistryEngineImpl.create();
    const docEngine = DocumentEngine.create(docCarry, fl, cr);
    const pe = PageEngine.create(docCarry.pages![0]!, fl, cr);
    pe.layout(docCarry.pages![0]!.children);
    docEngine.adoptPageEngines([pe]);
    docEngine.layout();

    const tfShort = pe.childFrameEngines[0]?.contentElement as { footnoteAreaResults?: unknown[] } | undefined;
    expect(tfShort?.footnoteAreaResults?.[0]).toHaveProperty('carryOverOut');

    const report2 = runPreflight(docCarry, { liveDocumentEngine: docEngine });
    const carryIssue = report2.issues.find((i) => i.id.startsWith('footnote-overset:carry:'));
    expect(carryIssue).toBeDefined();
    expect(carryIssue?.frameId).toBe('f-short');
  });

  it('detects stream carryOverUnplaced for a table story split residue with a placed block (NF3)', () => {
    const tallNote = Array.from({ length: 10 }, (_, i) => (i === 0 ? '각주 줄' : `\n각주 줄 ${i + 1}`));
    const tableData: TableData = {
      type: 'table',
      id: 'tbl-stream',
      colWidths: [40, 40],
      children: [
        {
          type: 'tr',
          id: 'tr-stream',
          height: 4,
          children: [
            {
              type: 'td',
              id: 'td-stream-1',
              children: [
                {
                  type: 'frame',
                  id: 'cf-stream-1',
                  position: 'static',
                  left: 0,
                  top: 0,
                  width: 1,
                  height: 1,
                  children: {
                    type: 'text-frame',
                    id: 'tf-stream-1',
                    content: ['본문 ', { content: '1', footnoteId: 'fn-tall' }],
                    column: 1,
                    gap: 0,
                  },
                },
              ],
            },
            { type: 'td', id: 'td-stream-2', children: [] },
          ],
        },
      ],
    };
    const doc: DocumentData = {
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontSize: 4 },
      footnotes: [{ id: 'fn-tall', content: tallNote }],
      footnoteOptions: { ...DEFAULT_FOOTNOTE_OPTIONS, allowSplitFootnotes: true },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontSize: 4 },
          children: [
            {
              type: 'frame',
              id: 'f-tbl-stream',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 24,
              children: tableData,
            },
          ],
        },
      ],
      tableStories: [{ id: 'ts-stream', frameIds: ['f-tbl-stream'], table: tableData }],
    };

    const report = runPreflight(doc);
    const streamCarry = report.issues.find((i) => i.id.startsWith('footnote-overset:stream-carry'));
    // 분할 정반 블록이 조각 프레임에 남아 있어도 잔여가 마지막 조각 이후 회수되지
    // 못하면 경고한다(placement 억제 금지 — 텍스트 프레임 carry 의미론과 정합).
    expect(streamCarry).toBeDefined();
    expect(streamCarry?.frameId).toBe('f-tbl-stream');
  });
});
