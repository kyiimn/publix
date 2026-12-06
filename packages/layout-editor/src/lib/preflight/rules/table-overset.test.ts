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
});
