import { describe, expect, it } from 'vitest';
import type { DocumentData, FrameData } from 'layout-element/react';
import { runPreflight } from '../preflight-runner';

const PARAGRAPH = '가나다라 마바사아';
const paragraphs = (count: number): string => Array.from({ length: count }, () => PARAGRAPH).join('\n');

const textFrame = (id: string, top: number, content: string): FrameData => ({
  type: 'frame',
  id: `f-${id}`,
  position: 'absolute',
  left: 10,
  top,
  width: 60,
  height: 30,
  children: { type: 'text-frame', id, content },
});

const documentOf = (children: FrameData[], stories?: DocumentData['stories']): DocumentData => ({
  width: 200,
  height: 200,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.5, lineGapMode: 'ratio' },
  textStyle: { fontSize: 5 },
  ...(stories !== undefined && { stories }),
  pages: [
    {
      id: 'p1',
      width: 200,
      height: 200,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      children,
    },
  ],
});

describe('문단 경계에서 시작하는 넘침 프리플라이트', () => {
  it('text-overset: 단독 프레임을 검출한다', () => {
    const report = runPreflight(documentOf([textFrame('tf', 10, paragraphs(6))]), {
      enabledRuleIds: ['text-overset'],
    });
    expect(report.issues.map((i) => i.frameId)).toEqual(['f-tf']);
    expect(report.issues[0]?.details?.overflowChars).toBe(2 * PARAGRAPH.length);
  });

  it('text-overset: 스레드 마지막 프레임만 검출한다', () => {
    const report = runPreflight(
      documentOf(
        [textFrame('head', 10, ''), textFrame('tail', 60, '')],
        [{ id: 'story-1', textFrameIds: ['head', 'tail'], content: paragraphs(12) }],
      ),
      { enabledRuleIds: ['text-overset'] },
    );
    expect(report.issues.map((i) => i.frameId)).toEqual(['f-tail']);
    expect(report.issues[0]?.details?.overflowChars).toBe(4 * PARAGRAPH.length);
  });

  it('text-overset: 딱 맞는 본문은 보고하지 않는다', () => {
    const report = runPreflight(documentOf([textFrame('tf', 10, paragraphs(4))]), {
      enabledRuleIds: ['text-overset'],
    });
    expect(report.issues).toEqual([]);
  });

  it('table-cell-issue: 표 셀을 검출한다', () => {
    const cellFrame: FrameData = {
      type: 'frame',
      id: 'cell-frame',
      left: 0,
      top: 0,
      width: 1,
      height: 1,
      children: { type: 'text-frame', id: 'cell-tf', content: '가\n나\n다\n라' },
    };
    const report = runPreflight(
      documentOf([
        {
          type: 'frame',
          id: 'f-table',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 40,
          height: 14,
          children: {
            type: 'table',
            id: 'tbl',
            colWidths: [40],
            children: [
              { type: 'tr', id: 'tr', height: 14, children: [{ type: 'td', id: 'td', children: [cellFrame] }] },
            ],
          },
        },
      ]),
      { enabledRuleIds: ['table-cell-issue'] },
    );
    expect(report.issues.map((i) => i.frameId)).toEqual(['f-table']);
    expect(report.issues[0]?.details?.oversetCells).toBe('A1');
  });
});
