import { readFileSync, unlinkSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, PDFRawStream, PDFStream } from 'pdf-lib';

vi.mock('@publix/imaging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/imaging')>();
  return {
    ...actual,
    getImageMeta: vi.fn(async () => ({ width: 100, height: 50, dpi: 72 })),
    convertImageToPdf: vi.fn(async (_inputPath: string, outPath: string) => {
      const doc = await PDFDocument.create();
      const p = doc.addPage([100, 50]);
      p.drawRectangle({ x: 0, y: 0, width: 100, height: 50 });
      const bytes = await doc.save();
      await writeFile(outPath, bytes);
    }),
    extractClipPathAsSvg: vi.fn(async () => null),
    extractMaskChannelAsSvg: vi.fn(async () => null),
    extractSvgPathDataEx: vi.fn(async () => ({ d: 'M 0 0 L 50 0 L 50 50 L 0 50 Z', viewBoxWidth: 100, viewBoxHeight: 50 })),
  };
});

import { imageToPdfSnippet } from '../lib/image-to-pdf-snippet.js';

const readPageContentText = (doc: PDFDocument): string => {
  const page = doc.getPage(0);
  const contents = page.node.Contents();
  const chunks: string[] = [];
  const decodeStream = (stream: PDFStream): string => {
    const raw = stream instanceof PDFRawStream ? stream.contents : (stream as PDFContentStream).getContents();
    try {
      return inflateSync(raw).toString('latin1');
    } catch {
      return Buffer.from(raw).toString('latin1');
    }
  };
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const item = doc.context.lookup(contents.get(i));
      if (item instanceof PDFStream) chunks.push(decodeStream(item));
    }
  } else if (contents instanceof PDFStream) {
    chunks.push(decodeStream(contents));
  }
  return chunks.join('\n');
};

describe('imageToPdfSnippet — flipX, flipY, & individual rotation CTM', () => {
  it('emits no extra cm transform operators when flipX/flipY/rotation are default', async () => {
    const out = await imageToPdfSnippet('dummy.png', {
      pageWidthMm: 25.4,
      pageHeightMm: 25.4,
      imageX: 0,
      imageY: 0,
      imageWidth: 25.4,
      imageHeight: 25.4,
    }, { skipPathExtraction: true });
    try {
      const doc = await PDFDocument.load(readFileSync(out));
      const ops = readPageContentText(doc);
      // Should not contain negative scale (-1 0 0 1 or 1 0 0 -1)
      expect(ops).not.toMatch(/-1 0 0 1 0 0 cm/);
      expect(ops).not.toMatch(/1 0 0 -1 0 0 cm/);
    } finally {
      unlinkSync(out);
    }
  });

  it('emits center-anchored translate, rotateDegrees(-rotation), and scale(sx, sy) operators', async () => {
    const out = await imageToPdfSnippet('dummy.png', {
      pageWidthMm: 25.4,
      pageHeightMm: 25.4,
      imageX: 0,
      imageY: 0,
      imageWidth: 25.4,
      imageHeight: 25.4,
      flipX: true,
      flipY: false,
      rotation: 90,
    }, { skipPathExtraction: true });
    try {
      const doc = await PDFDocument.load(readFileSync(out));
      const ops = readPageContentText(doc);
      // Center of 25.4mm (= 72pt) square is (36, 36)
      expect(ops).toContain('1 0 0 1 36 36 cm');
      // -90 deg in PDF: cos(-90)=0, sin(-90)=-1 -> [0 -1 1 0 0 0] cm
      expect(ops).toMatch(/0(?:\.\d+)?\s+-1\s+1\s+0(?:\.\d+)?\s+0\s+0\s+cm/);
      // flipX -> scale(-1, 1) -> -1 0 0 1 0 0 cm
      expect(ops).toContain('-1 0 0 1 0 0 cm');
      expect(ops).toContain('1 0 0 1 -36 -36 cm');
    } finally {
      unlinkSync(out);
    }
  });

  it('pushes CTM before SVG clip path when skipPathExtraction is false', async () => {
    const imaging = await import('@publix/imaging');
    vi.mocked(imaging.extractClipPathAsSvg).mockResolvedValueOnce('dummy.svg');

    const out = await imageToPdfSnippet('dummy.png', {
      pageWidthMm: 25.4,
      pageHeightMm: 25.4,
      imageX: 0,
      imageY: 0,
      imageWidth: 25.4,
      imageHeight: 25.4,
      flipY: true,
      rotation: 45,
    }, { skipPathExtraction: false });
    try {
      const doc = await PDFDocument.load(readFileSync(out));
      const ops = readPageContentText(doc);
      const scaleIdx = ops.indexOf('1 0 0 -1 0 0 cm');
      const clipIdx = ops.indexOf('W\nn');
      expect(scaleIdx).toBeGreaterThan(-1);
      expect(clipIdx).toBeGreaterThan(scaleIdx);
    } finally {
      unlinkSync(out);
    }
  });
});
