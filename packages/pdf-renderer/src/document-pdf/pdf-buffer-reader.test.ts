/**
 * Regression tests for the byte-exact PDF buffer reader powering
 * `lintPdfx4ArtworkFile` and `findRgbInArtworkFile`.
 *
 * Covers the exact cases where `pdf-lib` previously lost fidelity:
 * - Identical raw duplicate dictionary keys (`/ColorSpace ... /ColorSpace ...`)
 * - Raw `#XX` name escapes normalized by `pdf-lib`
 * - PDF 1.5+ xref streams (`/Type /XRef`) and object streams (`/Type /ObjStm`)
 * - Incremental `/Prev` xref chains
 *
 * @file document-pdf/pdf-buffer-reader.test.ts
 */

import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PdfEncryptError } from './classic-xref-reader.js';
import { createPdfBufferDocumentReader } from './pdf-buffer-reader.js';
import { findRgbInArtworkFile } from './find-rgb-in-artwork.js';
import { lintPdfx4ArtworkFile } from './pdfx4/lint-pdf-doc.js';

const buildClassicPdf = (objects: string[], rootNum = 1, extraTrailer = ''): Buffer => {
  const parts: string[] = ['%PDF-1.6\n'];
  const offsets: number[] = [0];
  let cursor = Buffer.byteLength(parts[0]!, 'latin1');
  objects.forEach((body, idx) => {
    offsets.push(cursor);
    const chunk = `${idx + 1} 0 obj\n${body}\nendobj\n`;
    parts.push(chunk);
    cursor += Buffer.byteLength(chunk, 'latin1');
  });
  const xrefStart = cursor;
  parts.push(`xref\n0 ${objects.length + 1}\n`);
  parts.push('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i++) {
    parts.push(`${String(offsets[i]!).padStart(10, '0')} 00000 n \n`);
  }
  parts.push(`trailer\n<< /Size ${objects.length + 1} /Root ${rootNum} 0 R ${extraTrailer}>>\nstartxref\n${xrefStart}\n%%EOF\n`);
  return Buffer.from(parts.join(''), 'latin1');
};

const writeUintBE = (buf: Buffer, offset: number, width: number, value: number): void => {
  let v = value;
  for (let i = width - 1; i >= 0; i--) {
    buf[offset + i] = v & 0xff;
    v = Math.floor(v / 256);
  }
};

const buildXrefStreamPdf = (options: {
  compressedObjects: Array<{ objNum: number; body: string }>;
  contentStream?: string;
  encrypt?: boolean;
}): Buffer => {
  const parts: Buffer[] = [Buffer.from('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let cursor = parts[0]!.length;

  // Build /ObjStm (obj 10) holding compressed objects
  const headerChunks: string[] = [];
  const bodyChunks: string[] = [];
  let relOffset = 0;
  for (const item of options.compressedObjects) {
    headerChunks.push(`${item.objNum} ${relOffset}`);
    const body = `${item.body}\n`;
    bodyChunks.push(body);
    relOffset += Buffer.byteLength(body, 'latin1');
  }
  const objStmHeader = `${headerChunks.join(' ')}\n`;
  const objStmRaw = Buffer.from(objStmHeader + bodyChunks.join(''), 'latin1');
  const objStmCompressed = deflateSync(objStmRaw);
  const objStmOffset = cursor;
  const objStmHead = Buffer.from(
    `10 0 obj\n<< /Type /ObjStm /N ${options.compressedObjects.length} /First ${Buffer.byteLength(objStmHeader, 'latin1')} /Filter /FlateDecode /Length ${objStmCompressed.length} >>\nstream\n`,
    'latin1',
  );
  const objStmTail = Buffer.from('\nendstream\nendobj\n', 'latin1');
  parts.push(objStmHead, objStmCompressed, objStmTail);
  cursor += objStmHead.length + objStmCompressed.length + objStmTail.length;

  let contentOffset: number | undefined;
  if (options.contentStream !== undefined) {
    const rawContent = Buffer.from(options.contentStream, 'latin1');
    const compContent = deflateSync(rawContent);
    contentOffset = cursor;
    const head = Buffer.from(
      `11 0 obj\n<< /Filter /FlateDecode /Length ${compContent.length} >>\nstream\n`,
      'latin1',
    );
    const tail = Buffer.from('\nendstream\nendobj\n', 'latin1');
    parts.push(head, compContent, tail);
    cursor += head.length + compContent.length + tail.length;
  }

  // Build XRef stream (obj 12) with /W [1 4 2]
  const size = 13;
  const entryWidth = 7;
  const xrefTable = Buffer.alloc(size * entryWidth);
  // Entry 0: free
  writeUintBE(xrefTable, 0, 1, 0);
  writeUintBE(xrefTable, 1, 4, 0);
  writeUintBE(xrefTable, 5, 2, 65535);
  // Compressed objects in objStm 10
  options.compressedObjects.forEach((item, index) => {
    const base = item.objNum * entryWidth;
    writeUintBE(xrefTable, base, 1, 2);
    writeUintBE(xrefTable, base + 1, 4, 10);
    writeUintBE(xrefTable, base + 5, 2, index);
  });
  // ObjStm 10 (type 1)
  writeUintBE(xrefTable, 10 * entryWidth, 1, 1);
  writeUintBE(xrefTable, 10 * entryWidth + 1, 4, objStmOffset);
  writeUintBE(xrefTable, 10 * entryWidth + 5, 2, 0);
  // Content stream 11 (type 1)
  if (contentOffset !== undefined) {
    writeUintBE(xrefTable, 11 * entryWidth, 1, 1);
    writeUintBE(xrefTable, 11 * entryWidth + 1, 4, contentOffset);
    writeUintBE(xrefTable, 11 * entryWidth + 5, 2, 0);
  }
  // XRef stream 12 (type 1)
  const xrefOffset = cursor;
  writeUintBE(xrefTable, 12 * entryWidth, 1, 1);
  writeUintBE(xrefTable, 12 * entryWidth + 1, 4, xrefOffset);
  writeUintBE(xrefTable, 12 * entryWidth + 5, 2, 0);

  const xrefComp = deflateSync(xrefTable);
  const encryptEntry = options.encrypt === true ? ' /Encrypt 9 0 R' : '';
  const xrefHead = Buffer.from(
    `12 0 obj\n<< /Type /XRef /Size ${size} /Root 1 0 R /W [1 4 2]${encryptEntry} /Filter /FlateDecode /Length ${xrefComp.length} >>\nstream\n`,
    'latin1',
  );
  const xrefTail = Buffer.from(`\nendstream\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`, 'latin1');
  parts.push(xrefHead, xrefComp, xrefTail);
  return Buffer.concat(parts);
};

describe('createPdfBufferDocumentReader — 바이트 정확 단일 PDF 리더', () => {
  it('동일 raw 중복 딕셔너리 키(/ColorSpace ... /ColorSpace ...)를 lintPdfx4ArtworkFile과 findRgbInArtworkFile이 모두 감지한다', async () => {
    const dupKeyPdf = buildClassicPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS0 /DeviceRGB >> /ColorSpace << /CS0 /DeviceCMYK >> >> >>',
    ]);

    const violations = await lintPdfx4ArtworkFile(dupKeyPdf, { outputIntentProfileId: 'id-1' });
    expect(violations.some((v) => v.ruleId === 'R-XREF' && v.message.includes('ColorSpace'))).toBe(true);

    await expect(findRgbInArtworkFile(dupKeyPdf)).rejects.toThrow(/duplicate dictionary key "\/ColorSpace"/i);
  });

  it('raw #XX 이스케이프 이름(/Color#53pace, /Dev#69ceRGB)을 pdf-lib 정규화 손실 없이 보존·감지한다', async () => {
    const escapedPdf = buildClassicPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /Color#53pace << /CS0 /Dev#69ceRGB >> >> >>',
    ]);

    const findings = await findRgbInArtworkFile(escapedPdf);
    expect(findings.some((f) => f.colorSpace === 'DeviceRGB')).toBe(true);

    const violations = await lintPdfx4ArtworkFile(escapedPdf, { outputIntentProfileId: 'id-1' });
    expect(violations.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
  });

  it('PDF 1.5+ /XRef 스트림과 /ObjStm 압축 객체 스트림에서 RGB 및 동일 raw 중복 키를 감지한다', async () => {
    const rgbXrefStreamPdf = buildXrefStreamPdf({
      compressedObjects: [
        { objNum: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
        { objNum: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
        { objNum: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 11 0 R >>' },
      ],
      contentStream: '1 0 0 rg 10 10 50 50 re f\n',
    });

    const findings = await findRgbInArtworkFile(rgbXrefStreamPdf);
    expect(findings.some((f) => f.colorSpace === 'DeviceRGB')).toBe(true);

    const dupObjStmPdf = buildXrefStreamPdf({
      compressedObjects: [
        { objNum: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
        { objNum: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
        {
          objNum: 3,
          body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS0 /DeviceRGB >> /ColorSpace << /CS0 /DeviceCMYK >> >> >>',
        },
      ],
    });

    const violations = await lintPdfx4ArtworkFile(dupObjStmPdf, { outputIntentProfileId: 'id-1' });
    expect(violations.some((v) => v.ruleId === 'R-XREF' && v.message.includes('ColorSpace'))).toBe(true);
  });

  it('증분 업데이트(/Prev 체인) PDF에서 최신 xref 섹션이 이전 객체를 덮어쓴다', async () => {
    const basePdf = buildClassicPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R >>',
      '<< /Length 25 >>\nstream\n0 0 0 1 k 0 0 10 10 re f\nendstream',
    ]);
    const prevXrefOffset = basePdf.indexOf('\nxref\n') + 1;
    const updatedObjOffset = basePdf.length;
    const newContent = '1 0 0 rg 0 0 10 10 re f';
    const updateBody = `4 0 obj\n<< /Length ${newContent.length} >>\nstream\n${newContent}\nendstream\nendobj\n`;
    const newXrefOffset = updatedObjOffset + Buffer.byteLength(updateBody, 'latin1');
    const incremental = Buffer.concat([
      basePdf,
      Buffer.from(
        `${updateBody}xref\n4 1\n${String(updatedObjOffset).padStart(10, '0')} 00000 n \ntrailer\n<< /Size 5 /Root 1 0 R /Prev ${prevXrefOffset} >>\nstartxref\n${newXrefOffset}\n%%EOF\n`,
        'latin1',
      ),
    ]);

    const findings = await findRgbInArtworkFile(incremental);
    expect(findings.some((f) => f.colorSpace === 'DeviceRGB')).toBe(true);
  });

  it('암호화된 /XRef 스트림은 PdfEncryptError를 던진다', async () => {
    const encrypted = buildXrefStreamPdf({
      compressedObjects: [
        { objNum: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
        { objNum: 2, body: '<< /Type /Pages /Kids [] /Count 0 >>' },
      ],
      encrypt: true,
    });
    await expect(createPdfBufferDocumentReader(encrypted)).rejects.toThrow(PdfEncryptError);
  });
});
