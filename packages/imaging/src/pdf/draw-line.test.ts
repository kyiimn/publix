import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDocument, PDFContentStream } from 'pdf-lib';
import { drawLine } from './draw-line.js';

const getPageStreamText = (page: ReturnType<PDFDocument['addPage']>): string => {
  const contents = page.node.Contents();
  if (!contents) return '';
  if (contents instanceof PDFArray) {
    const parts: string[] = [];
    for (let i = 0; i < contents.size(); i++) {
      const el = contents.lookup(i);
      if (el instanceof PDFContentStream) parts.push(el.getContentsString());
    }
    return parts.join('\n');
  }
  if (contents instanceof PDFContentStream) {
    return contents.getContentsString();
  }
  return '';
};

describe('drawLine PDF operators', () => {
  it('draws solid, dashed, dotted, dash-dot, and double lines with CMYK stroke', async () => {
    const styles = ['solid', 'dashed', 'dotted', 'dash-dot', 'double'] as const;
    for (const strokeStyle of styles) {
      const doc = await PDFDocument.create();
      const page = doc.addPage([595, 842]);
      drawLine(page, {
        rect: { x: 10, y: 20, width: 50, height: 1 },
        color: { c: 0, m: 255, y: 255, k: 0 },
        strokeWidth: 1,
        strokeStyle,
        lineCap: 'round',
        startArrow: 'none',
        endArrow: 'none',
        arrowScale: 1,
      });
      const text = getPageStreamText(page);
      expect(text).toContain('0 1 1 0 K');
      expect(text).toContain('1 J'); // round cap
      expect(text).toContain('S');
      if (strokeStyle === 'dashed' || strokeStyle === 'dotted' || strokeStyle === 'dash-dot') {
        expect(text).toContain('d');
      }
      if (strokeStyle === 'double') {
        // Two parallel strokes
        const strokeMatches = text.match(/\nS\b|\sS\b/g) ?? [];
        expect(strokeMatches.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('draws all 7 active arrowheads and resets dash pattern before arrowheads', async () => {
    const arrows = [
      'triangle',
      'triangle-open',
      'stealth',
      'circle',
      'circle-open',
      'diamond',
      'bar',
    ] as const;

    for (const endArrow of arrows) {
      const doc = await PDFDocument.create();
      const page = doc.addPage([595, 842]);
      drawLine(page, {
        rect: { x: 10, y: 20, width: 50, height: 0.5 },
        color: { c: 0, m: 0, y: 0, k: 255 },
        strokeWidth: 0.5,
        strokeStyle: 'dashed',
        lineCap: 'butt',
        startArrow: 'none',
        endArrow,
        arrowScale: 1,
      });
      const text = getPageStreamText(page);
      expect(text).toContain('[] 0 d'); // dash reset before arrowhead
      if (endArrow === 'triangle' || endArrow === 'stealth' || endArrow === 'diamond' || endArrow === 'circle') {
        expect(text).toContain('0 0 0 1 k');
        expect(text).toContain('f');
      } else {
        expect(text).toContain('S');
      }
    }
  });

  it('applies rotation CTM with exact sign and axis transformation for 45°, 90°, -30°', async () => {
    for (const rotation of [45, 90, -30]) {
      const doc = await PDFDocument.create();
      const page = doc.addPage([595, 842]);
      drawLine(page, {
        rect: { x: 20, y: 30, width: 40, height: 0.5 },
        color: { c: 0, m: 0, y: 0, k: 255 },
        strokeWidth: 0.5,
        strokeStyle: 'solid',
        lineCap: 'butt',
        startArrow: 'none',
        endArrow: 'none',
        arrowScale: 1,
        rotation,
      });
      const text = getPageStreamText(page);
      expect(text).toContain('q');
      expect(text).toContain('cm');
      expect(text).toContain('Q');

      // Verify rotateDegrees(-rotation) produces cos(-rot), sin(-rot), -sin(-rot), cos(-rot)
      const rad = (-rotation * Math.PI) / 180;
      const cmLines = text.split('\n').filter((l) => l.endsWith(' cm'));
      expect(cmLines.length).toBeGreaterThanOrEqual(4);
      const rotParts = cmLines[1]!.split(' ').map(Number);
      expect(rotParts[0]).toBeCloseTo(Math.cos(rad), 4);
      expect(rotParts[1]).toBeCloseTo(Math.sin(rad), 4);
      expect(rotParts[2]).toBeCloseTo(-Math.sin(rad), 4);
      expect(rotParts[3]).toBeCloseTo(Math.cos(rad), 4);
    }
  });
});
