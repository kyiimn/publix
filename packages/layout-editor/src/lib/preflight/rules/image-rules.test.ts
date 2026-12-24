import { describe, expect, it } from 'vitest';
import type { DocumentData } from 'layout-element/react';
import { runPreflight } from '../preflight-runner';

describe('IMAGE_PREFLIGHT_RULES (rules 9..14; table-overset in table-overset.test.ts)', () => {
  it('9..12. detects missing image source, low effective DPI (profile-aware), aspect distortion, and extreme upscaling', () => {
    const doc: DocumentData = {
      width: 250,
      height: 350,
      columns: 4,
      gap: 4,
      paragraphStyle: {},
      textStyle: {},
      pages: [
        {
          id: 'p1',
          width: 250,
          height: 350,
          columns: 4,
          gap: 4,
          paragraphStyle: {},
          textStyle: {},
          children: [
            // 1) 빈 URL 이미지
            {
              type: 'frame',
              id: 'f-missing-url',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 40,
              height: 40,
              children: {
                type: 'image',
                id: 'img-missing',
                url: '',
                dpi: 300,
              },
            },
            // 2) 원본 50x50mm @ 300DPI 이미지를 100x100mm 프레임에 배치 -> 유효 150 DPI (200% 확대)
            //    신문(150 DPI 기준)은 통과, 일반 DTP(300 DPI 기준)는 경고
            {
              type: 'frame',
              id: 'f-150dpi',
              position: 'absolute',
              left: 60,
              top: 10,
              width: 100,
              height: 100,
              children: {
                type: 'image',
                id: 'img-150dpi',
                url: 'https://example.com/photo.jpg',
                dpi: 300,
                originalWidth: 50,
                originalHeight: 50,
                objectFit: 'cover',
              },
            },
            // 3) 원본 50x50mm @ 300DPI 이미지를 200x100mm 프레임에 objectFit: 'fill' 배치 ->
            //    가로 400%(75 DPI), 세로 200%(150 DPI) -> 유효 75 DPI (DTP critical < 100 Error) + 비율 왜곡(50%) + 과확대(400%)
            {
              type: 'frame',
              id: 'f-distorted-upscaled',
              position: 'absolute',
              left: 10,
              top: 130,
              width: 200,
              height: 100,
              children: {
                type: 'image',
                id: 'img-distorted',
                url: 'https://example.com/banner.jpg',
                dpi: 300,
                originalWidth: 50,
                originalHeight: 50,
                objectFit: 'fill',
              },
            },
          ],
        },
      ],
    };

    const newspaperReport = runPreflight(doc, {
      profileId: 'newspaper',
      enabledRuleIds: [
        'image-missing-source',
        'image-low-effective-dpi',
        'image-aspect-ratio-distortion',
        'image-extreme-upscaling',
      ],
    });

    // 신문(150 DPI)에서는 f-150dpi가 통과해야 함
    expect(
      newspaperReport.issues.some(
        (i) => i.ruleId === 'image-low-effective-dpi' && i.frameId === 'f-150dpi',
      ),
    ).toBe(false);

    const dtpReport = runPreflight(doc, {
      profileId: 'dtp',
      enabledRuleIds: [
        'image-missing-source',
        'image-low-effective-dpi',
        'image-aspect-ratio-distortion',
        'image-extreme-upscaling',
      ],
    });

    // 일반 DTP(300 DPI)에서는 f-150dpi가 warning, f-distorted-upscaled(75 DPI < 100 DPI)는 error
    const dpi150Issue = dtpReport.issues.find(
      (i) => i.ruleId === 'image-low-effective-dpi' && i.frameId === 'f-150dpi',
    );
    expect(dpi150Issue?.severity).toBe('warning');
    expect(dpi150Issue?.details?.effectiveDpi).toBe(150);

    const dpi75Issue = dtpReport.issues.find(
      (i) => i.ruleId === 'image-low-effective-dpi' && i.frameId === 'f-distorted-upscaled',
    );
    expect(dpi75Issue?.severity).toBe('error');
    expect(dpi75Issue?.details?.effectiveDpi).toBe(75);

    expect(
      dtpReport.issues.some(
        (i) => i.ruleId === 'image-missing-source' && i.frameId === 'f-missing-url',
      ),
    ).toBe(true);
    const distortionIssue = dtpReport.issues.find(
      (i) => i.ruleId === 'image-aspect-ratio-distortion' && i.frameId === 'f-distorted-upscaled',
    );
    expect(distortionIssue?.details).toMatchObject({
      scaleXPct: 400,
      scaleYPct: 200,
      distortionPct: 50,
    });
    const upscalingIssue = dtpReport.issues.find(
      (i) => i.ruleId === 'image-extreme-upscaling' && i.frameId === 'f-distorted-upscaled',
    );
    expect(upscalingIssue?.details).toMatchObject({ maxScalePct: 400 });
  });

  it('13 & 14. detects unstyled empty container frame (ignoring styled box) and table cell text overset', () => {
    const doc: DocumentData = {
      width: 200,
      height: 200,
      columns: 4,
      gap: 4,
      paragraphStyle: { lineGap: 1.4, lineGapMode: 'ratio' },
      textStyle: { fontSize: 6 },
      colors: {
        K100: { c: 0, m: 0, y: 0, k: 255 },
      },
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
            // 완전 빈 프레임 -> 검출
            {
              type: 'frame',
              id: 'f-empty-box',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 30,
              height: 30,
            },
            // 배경색이 있는 장식용 박스 -> 제외
            {
              type: 'frame',
              id: 'f-styled-box',
              position: 'absolute',
              left: 50,
              top: 10,
              width: 30,
              height: 30,
              backgroundColor: 'K100',
            },
            // 셀 텍스트가 넘치는 테이블
            {
              type: 'frame',
              id: 'f-table',
              position: 'absolute',
              left: 10,
              top: 60,
              width: 20,
              height: 8,
              children: {
                type: 'table',
                id: 'tbl-1',
                colWidths: [20],
                children: [
                  {
                    type: 'tr',
                    id: 'tr-1',
                    height: 8,
                    children: [
                      {
                        type: 'td',
                        id: 'td-1',
                        children: [
                          {
                            type: 'frame',
                            id: 'cell-frame-1',
                            left: 0,
                            top: 0,
                            width: 1,
                            height: 1,
                            children: {
                              type: 'text-frame',
                              id: 'cell-tf-1',
                              content: '표 셀 높이를 초과하는 아주 긴 텍스트입니다. 셀 오버플로 검출.',
                            },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const report = runPreflight(doc, {
      enabledRuleIds: ['frame-empty-container', 'table-cell-issue'],
    });

    const emptyIssues = report.issues.filter((i) => i.ruleId === 'frame-empty-container');
    expect(emptyIssues.map((i) => i.frameId)).toEqual(['f-empty-box']);

    const tableIssue = report.issues.find((i) => i.ruleId === 'table-cell-issue');
    expect(tableIssue).toBeDefined();
    expect(tableIssue?.selectableFrameId).toBe('f-table');
    expect(tableIssue?.details?.oversetCells).toBe('A1');
  });
});
