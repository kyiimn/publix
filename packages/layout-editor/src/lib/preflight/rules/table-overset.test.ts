import { describe, it, expect } from 'vitest';
import type { DocumentData } from 'layout-element/react';
import { runPreflight } from '../preflight-runner';

describe('table-overset preflight rule', () => {
  it('detects overset when natural/at-least table exceeds parent frame height', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
          children: [
            {
              type: 'frame',
              id: 'f-tbl-over',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 100,
              height: 15,
              children: {
                type: 'table',
                id: 'tbl-over',
                rowSizing: 'natural',
                colWidths: [100],
                children: [
                  { type: 'tr', id: 'r1', height: 10, heightMode: 'at-least', children: [{ type: 'td', id: 'c1', children: [] }] },
                  { type: 'tr', id: 'r2', height: 10, heightMode: 'at-least', children: [{ type: 'td', id: 'c2', children: [] }] },
                ],
              },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc, { enabledRuleIds: ['table-overset'] });
    const oversetIssues = report.issues.filter((i) => i.ruleId === 'table-overset');
    expect(oversetIssues).toHaveLength(1);
    expect(oversetIssues[0]?.selectableFrameId).toBe('f-tbl-over');
  });

  it('does not flag legacy fit-frame tables', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
          children: [
            {
              type: 'frame',
              id: 'f-tbl-fit',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 100,
              height: 15,
              children: {
                type: 'table',
                id: 'tbl-fit',
                colWidths: [100],
                children: [
                  { type: 'tr', id: 'r1', height: 10, children: [{ type: 'td', id: 'c1', children: [] }] },
                  { type: 'tr', id: 'r2', height: 10, children: [{ type: 'td', id: 'c2', children: [] }] },
                ],
              },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc, { enabledRuleIds: ['table-overset'] });
    expect(report.issues.filter((i) => i.ruleId === 'table-overset')).toHaveLength(0);
  });

  it('detects overset when TableStory has unplaced rows at the tail frame', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
          children: [
            {
              type: 'frame',
              id: 'f-story-1',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 100,
              height: 25,
              children: [],
            },
          ],
        },
        {
          id: 'p2',
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
          children: [
            {
              type: 'frame',
              id: 'f-story-2',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 100,
              height: 25,
              children: [],
            },
          ],
        },
      ],
      tableStories: [
        {
          id: 'story-1',
          frameIds: ['f-story-1', 'f-story-2'],
          table: {
            type: 'table',
            id: 'tbl-story',
            rowSizing: 'natural',
            colWidths: [100],
            children: [
              { type: 'tr', id: 'r1', height: 10, children: [{ type: 'td', id: 'c1', children: [] }] },
              { type: 'tr', id: 'r2', height: 10, children: [{ type: 'td', id: 'c2', children: [] }] },
              { type: 'tr', id: 'r3', height: 10, children: [{ type: 'td', id: 'c3', children: [] }] },
              { type: 'tr', id: 'r4', height: 10, children: [{ type: 'td', id: 'c4', children: [] }] },
              { type: 'tr', id: 'r5', height: 10, children: [{ type: 'td', id: 'c5', children: [] }] },
              { type: 'tr', id: 'r6', height: 10, children: [{ type: 'td', id: 'c6', children: [] }] },
            ],
          },
        },
      ],
    };

    const report = runPreflight(doc, { enabledRuleIds: ['table-overset'] });
    const oversetIssues = report.issues.filter((i) => i.ruleId === 'table-overset');
    expect(oversetIssues).toHaveLength(1);
    expect(oversetIssues[0]?.selectableFrameId).toBe('f-story-2');
    expect(oversetIssues[0]?.details?.overflowRowCount).toBe(2);
  });
});
