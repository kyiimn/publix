import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DocumentData } from 'layout-element/engine';
import { extractPostData } from './extract-post-data.js';
import type { FontEntry } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_TTF_PATH = resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_ENTRY: FontEntry = {
  family: 'Myoungjo',
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

describe('Define Lists (listName) — PDF multi-page continuity', () => {
  it('continues named list numbering across non-threaded frames on different pages in PrintPostData', async () => {
    const docData: DocumentData = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
      lists: [{ name: 'figure', continueAcrossStories: true, continueAcrossPages: true }],
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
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
                content: '가',
                paragraphs: [
                  { paragraphStyle: { textAlign: 'left', listStyle: { type: 'decimal', listName: 'figure', format: '[{n}]' } } },
                ],
              },
            },
          ],
        },
        {
          id: 'p2',
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
          children: [
            {
              type: 'frame',
              id: 'f2',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: {
                type: 'text-frame',
                id: 'tf2',
                content: '나',
                paragraphs: [
                  { paragraphStyle: { textAlign: 'left', listStyle: { type: 'decimal', listName: 'figure', format: '[{n}]' } } },
                ],
              },
            },
          ],
        },
      ],
    };

    const result = await extractPostData({
      documentData: docData,
      fonts: [FONT_ENTRY],
      colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
    });

    const pages = [];
    for await (const p of result.pages) {
      if ('postData' in p) pages.push(p);
    }

    const page1Text = pages[0]!.postData.flatMap((p) => p.chars ?? []).map((c) => c.char).join('');
    const page2Text = pages[1]!.postData.flatMap((p) => p.chars ?? []).map((c) => c.char).join('');
    expect(page1Text).toBe('[1]가');
    expect(page2Text).toBe('[2]나');
  });
});
