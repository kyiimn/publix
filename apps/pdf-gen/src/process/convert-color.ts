import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import fs from 'node:fs';
import type { ColorMap } from 'layout-element';
import { createLogger } from '@paper-gen/core';

const logger = createLogger('ConvertColor');

const EPSILON = 0.05;

function replaceColorsInString(
  content: string,
  colorDict: ColorMap[],
  match: string,
  rStr: string,
  gStr: string,
  bStr: string,
  operator: string,
): string {
  const r = parseFloat(rStr);
  const g = parseFloat(gStr);
  const b = parseFloat(bStr);

  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return match;

  const target = colorDict.find((map) => {
    const normR = map.rgb.r / 255;
    const normG = map.rgb.g / 255;
    const normB = map.rgb.b / 255;
    return (
      Math.abs(r - normR) < EPSILON &&
      Math.abs(g - normG) < EPSILON &&
      Math.abs(b - normB) < EPSILON
    );
  });

  if (target) {
    const { c, m, y, k } = target.cmyk;
    const newOp = operator === 'rg' ? 'k' : 'K';
    return `${c.toFixed(3)} ${m.toFixed(3)} ${y.toFixed(3)} ${k.toFixed(3)} ${newOp}`;
  }

  return match;
}

export const processConvertColor = async (
  inputPath: string,
  outputPath: string,
  colorDict: ColorMap[],
): Promise<void> => {
  logger.log('Loading PDF...');
  const existingPdfBytes = fs.readFileSync(inputPath);

  const pdfDoc = await PDFDocument.load(existingPdfBytes);

  const rawObjects = pdfDoc.context.enumerateIndirectObjects();
  let modifiedCount = 0;

  logger.log(`Scanning ${rawObjects.length} objects...`);

  const regex = /([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+(rg|RG)/g;

  for (const [ref, obj] of rawObjects) {
    if (!(obj instanceof PDFRawStream)) {
      continue;
    }

    const dict = obj.dict;
    const subtype = dict.get(PDFName.of('Subtype'));
    const type = dict.get(PDFName.of('Type'));

    if (subtype === PDFName.of('Image')) continue;
    if (subtype === PDFName.of('Font')) continue;
    if (type === PDFName.of('FontDescriptor')) continue;

    let textContent: string;
    try {
      const decodedBuffer = decodePDFRawStream(obj).decode();
      textContent = Array.from(decodedBuffer).map((byte) => String.fromCharCode(byte)).join('');
    } catch {
      continue;
    }

    const newTextContent = textContent.replace(regex, (match, rStr, gStr, bStr, operator) =>
      replaceColorsInString(textContent, colorDict, match, rStr as string, gStr as string, bStr as string, operator as string),
    );

    if (textContent !== newTextContent) {
      const newBytes = new Uint8Array(newTextContent.length);
      for (let i = 0; i < newTextContent.length; i++) {
        newBytes[i] = newTextContent.charCodeAt(i);
      }

      const newStream = pdfDoc.context.flateStream(newBytes);

      obj.dict.entries().forEach(([key, value]) => {
        if (key !== PDFName.of('Length') && key !== PDFName.of('Filter')) {
          newStream.dict.set(key, value);
        }
      });

      pdfDoc.context.assign(ref, newStream);
      modifiedCount++;
    }
  }

  logger.log(`Modified ${modifiedCount} streams (Pages/XObjects).`);

  const pdfBytes = await pdfDoc.save();
  fs.writeFileSync(outputPath, pdfBytes);
  logger.log(`Saved to ${outputPath}`);
};