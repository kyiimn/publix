import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { link, mkdtemp, open, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { FsWriteFaultState } from '../__test__/fs-write-fault.js';

const fsWriteFault = vi.hoisted((): FsWriteFaultState => ({ failAfterWrites: null }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const { createFaultInjectingOpen } = await import('../__test__/fs-write-fault.js');
  return {
    ...actual,
    open: createFaultInjectingOpen(actual.open, fsWriteFault),
  };
});
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, cmyk } from 'pdf-lib';
import { inspectIccProfile } from '@publix/imaging';
import { makeMinimalIcc } from '../__test__/icc-fixture.js';
import { buildPdfx4XmpMetadata } from './xmp-metadata.js';
import { validatePdfx4 } from './validate-pdfx4.js';
import {
  assertValidPdfx4OutputIntent,
  stampPdfx4,
  type StampPdfx4Options,
} from './stamp-pdfx4.js';
import {
  encodePdfName,
  encodePdfNumber,
  encodePdfString,
  formatPdfDateUtc,
  validateRegistryOutputConditionIdentifier,
} from '../pdfx/stamp-helpers.js';
import { encodePdfTextString } from './pdf-strings.js';
import { ICC_REGISTRY_URL, type Pdfx4OutputIntent } from './types.js';
import {
  formatClassicXrefEntry,
  FREE_XREF_ENTRY,
  readClassicXrefFromPath,
  readClassicXrefStreaming,
  readExact,
  readObjectPrefix,
  readStreamDataStart,
} from '../classic-xref-reader.js';
import { mergePdfs } from '../merge-pdfs.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_PATH = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc/JapanColor2001Coated.icc');
const ICC_BYTES = new Uint8Array(readFileSync(ICC_PATH));

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'stamp-pdfx4-'));
  tempDirs.push(dir);
  return dir;
};

const OUTPUT_INTENT: Pdfx4OutputIntent = {
  outputConditionIdentifier: 'JC200103',
  outputCondition: 'Japan Color 2001 Coated',
  registryName: ICC_REGISTRY_URL,
  iccProfile: ICC_BYTES,
  iccProfileName: 'JapanColor2001Coated.icc',
};

const STAMPED_AT = new Date('2026-12-24T01:02:03Z');

const buildOptions = (
  inputPath: string,
  outputPath: string,
  overrides: Partial<StampPdfx4Options> = {},
): StampPdfx4Options => ({
  inputPath,
  outputPath,
  xmpMetadata: buildPdfx4XmpMetadata({
    title: 'title',
    producer: 'publix',
    creatorTool: 'publix-test',
    documentId: '12345678-1234-4123-8123-123456789abc',
    createdAt: STAMPED_AT,
  }),
  outputIntent: OUTPUT_INTENT,
  producer: 'publix',
  stampedAt: STAMPED_AT,
  ...overrides,
});

const createPdf = async (dir: string, name: string): Promise<string> => {
  const pdfDoc = await PDFDocument.create();
  const page1 = pdfDoc.addPage([200, 100]);
  page1.drawRectangle({ x: 10, y: 10, width: 20, height: 20 });
  page1.drawText('hello', { x: 10, y: 50, size: 12 });
  const page2 = pdfDoc.addPage([210, 100]);
  page2.drawRectangle({ x: 5, y: 5, width: 10, height: 10 });
  const bytes = await pdfDoc.save({ useObjectStreams: false });
  const filePath = join(dir, name);
  await writeFile(filePath, bytes);
  return filePath;
};

const parseXrefEntries = (text: string): Map<number, { offset: number; gen: number; type: string }> => {
  const entries = new Map<number, { offset: number; gen: number; type: string }>();
  const match = /xref\n0 (\d+)\n/.exec(text);
  if (match === null) throw new Error('xref not found');
  const count = Number(match[1]);
  let cursor = match.index + match[0].length;
  for (let i = 0; i < count; i++) {
    const line = text.slice(cursor, cursor + 20);
    cursor += 20;
    const parts = /^(\d{10}) (\d{5}) ([nf])/.exec(line);
    if (parts === null) throw new Error(`bad xref entry at ${i}: ${JSON.stringify(line)}`);
    if (i > 0) {
      entries.set(i, { offset: Number(parts[1]), gen: Number(parts[2]), type: parts[3] ?? '' });
    }
  }
  return entries;
};

const buildMinimalPdf = (infoBeforeCatalog: boolean): Buffer => {
  const objects: Array<{ num: number; body: string }> = infoBeforeCatalog
    ? [
        { num: 1, body: '<< /Producer (old) /CreationDate (D:20200101000000Z) >>' },
        { num: 2, body: '<< /Type /Catalog /Pages 3 0 R >>' },
        { num: 3, body: '<< /Type /Pages /Kids [4 0 R] /Count 1 >>' },
        { num: 4, body: '<< /Type /Page /Parent 3 0 R /MediaBox [0 0 100 100] /Contents 5 0 R >>' },
        { num: 5, body: '<< /Length 4 >>\nstream\nq Q\nendstream' },
      ]
    : [
        { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
        { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
        { num: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 5 0 R >>' },
        { num: 4, body: '<< /Producer (old) >>' },
        { num: 5, body: '<< /Length 4 >>\nstream\nq Q\nendstream' },
      ];
  const rootNum = infoBeforeCatalog ? 2 : 1;
  const infoNum = infoBeforeCatalog ? 1 : 4;
  let text = '%PDF-1.7\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(text, 'latin1'));
    text += `${obj.num} 0 obj\n${obj.body}\nendobj\n`;
  }
  const xrefStart = Buffer.byteLength(text, 'latin1');
  text += `xref\n0 ${objects.length + 1}\n${FREE_XREF_ENTRY}`;
  for (const offset of offsets) text += formatClassicXrefEntry(offset);
  text += `trailer\n<< /Size ${objects.length + 1} /Root ${rootNum} 0 R /Info ${infoNum} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(text, 'latin1');
};

describe('stampPdfx4 — PDF/X-4 스탬프', () => {
  it('스탬프 뒤 pdf-lib 로드·면 수·콘텐츠 스트림이 유지된다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    const inputDoc = await PDFDocument.load(await readFile(inputPath));
    await stampPdfx4(buildOptions(inputPath, outputPath));

    const outputText = (await readFile(outputPath)).toString('latin1');
    expect(outputText.startsWith('%PDF-1.6\n')).toBe(true);
    const outputDoc = await PDFDocument.load(await readFile(outputPath));
    expect(outputDoc.getPageCount()).toBe(inputDoc.getPageCount());

    const getContentBytes = (doc: PDFDocument, pageIndex: number): Buffer => {
      const contents = doc.getPage(pageIndex).node.Contents();
      if (contents === undefined) return Buffer.alloc(0);
      if (contents instanceof PDFRawStream) return Buffer.from(contents.contents);
      if (contents instanceof PDFArray) {
        const parts: Buffer[] = [];
        for (let i = 0; i < contents.size(); i++) {
          const stream = contents.lookup(i);
          if (stream instanceof PDFRawStream) parts.push(Buffer.from(stream.contents));
        }
        return Buffer.concat(parts);
      }
      throw new Error('unexpected /Contents type');
    };
    for (let i = 0; i < inputDoc.getPageCount(); i++) {
      expect(getContentBytes(outputDoc, i).equals(getContentBytes(inputDoc, i))).toBe(true);
    }

    const catalogKeys = [...outputDoc.catalog.entries()].map(([key]) => key.asString());
    expect(new Set(catalogKeys)).toEqual(new Set(['/Type', '/Pages', '/OutputIntents', '/Metadata']));
    expect(outputDoc.catalog.lookup(PDFName.of('Pages'))).toBeDefined();
  });

  it('트레일러 /ID가 정확한 MD5 공식 값이고 날짜·Info·기존 Info free가 정확하다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    const inputXref = await readClassicXrefFromPath(inputPath);
    await stampPdfx4(buildOptions(inputPath, outputPath));
    const bytes = await readFile(outputPath);
    const text = bytes.toString('latin1');

    const pdfDate = formatPdfDateUtc(STAMPED_AT);
    const expectedId = createHash('md5')
      .update(`${pdfDate}|${resolve(outputPath)}|${bytes.length}|publix|PDF/X-4`)
      .digest('hex');
    const idMatch = /\/ID \[<([0-9a-f]{32})> <([0-9a-f]{32})>\]/.exec(text);
    expect(idMatch).not.toBeNull();
    expect(idMatch?.[1]).toBe(expectedId);
    expect(idMatch?.[2]).toBe(expectedId);
    expect(text).not.toContain('/Prev');
    expect(text).toContain(`/CreationDate (${pdfDate})`);
    expect(text).toContain(`/ModDate (${pdfDate})`);
    expect(text).toContain('/GTS_PDFXVersion (PDF/X-4)');
    expect(text).toContain('/Trapped /False');

    const entries = parseXrefEntries(text);
    if (inputXref.infoNum !== undefined) {
      expect(entries.get(inputXref.infoNum)?.type).toBe('f');
    }
  });

  it('Outlines를 보존하고 미지원 카탈로그 키를 제거하며 한글 outputCondition/producer를 UTF-16BE로 기록한다', async () => {
    const dir = await tempDir();
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([200, 100]);
    const outlines = PDFDict.withContext(pdfDoc.context);
    outlines.set(PDFName.of('Type'), PDFName.of('Outlines'));
    outlines.set(PDFName.of('Count'), PDFNumber.of(0));
    const outlinesRef = pdfDoc.context.register(outlines);
    pdfDoc.catalog.set(PDFName.of('Outlines'), outlinesRef);
    pdfDoc.catalog.set(PDFName.of('ViewerPreferences'), PDFDict.withContext(pdfDoc.context));
    const inputPath = join(dir, 'outlines.pdf');
    await writeFile(inputPath, await pdfDoc.save({ useObjectStreams: false }));

    const outputPath = join(dir, 'out.pdf');
    const koreanProducer = '퍼블릭스 생성기';
    const koreanCondition = '인쇄 조건 한글';
    await stampPdfx4(buildOptions(inputPath, outputPath, {
      producer: koreanProducer,
      outputIntent: {
        ...OUTPUT_INTENT,
        outputCondition: koreanCondition,
      },
    }));

    const outBytes = await readFile(outputPath);
    const outText = outBytes.toString('latin1');
    expect(outText).toContain(encodePdfTextString(koreanProducer).toString('latin1'));
    expect(outText).toContain(encodePdfTextString(koreanCondition).toString('latin1'));

    const outDoc = await PDFDocument.load(outBytes);
    const preservedOutlines = outDoc.catalog.lookup(PDFName.of('Outlines'));
    expect(preservedOutlines).toBeInstanceOf(PDFDict);
    if (preservedOutlines instanceof PDFDict) {
      const type = preservedOutlines.lookup(PDFName.of('Type'));
      expect(type).toBeInstanceOf(PDFName);
      if (type instanceof PDFName) expect(type.decodeText()).toBe('Outlines');
      const count = preservedOutlines.lookup(PDFName.of('Count'));
      expect(count).toBeInstanceOf(PDFNumber);
      if (count instanceof PDFNumber) expect(count.asNumber()).toBe(0);
    }
    expect(outDoc.catalog.get(PDFName.of('ViewerPreferences'))).toBeDefined();
  });

  it('inputPath === outputPath 및 symlink/hardlink 별칭과 /XRefStm·/Encrypt 입력을 거부하고 실패 시 출력을 남기지 않는다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    await expect(stampPdfx4(buildOptions(inputPath, inputPath))).rejects.toThrow('must differ');

    const symPath = join(dir, 'sym.pdf');
    await symlink(inputPath, symPath);
    await expect(stampPdfx4(buildOptions(inputPath, symPath))).rejects.toThrow('must differ');

    const hardPath = join(dir, 'hard.pdf');
    await link(inputPath, hardPath);
    await expect(stampPdfx4(buildOptions(inputPath, hardPath))).rejects.toThrow('must differ');

    const original = await readFile(inputPath, 'latin1');
    const idx = original.lastIndexOf('trailer');

    const xrefStmPath = join(dir, 'xrefstm.pdf');
    await writeFile(
      xrefStmPath,
      Buffer.from(`${original.slice(0, idx)}trailer\n<< /XRefStm 10 ${original.slice(idx + 'trailer\n<<'.length)}`, 'latin1'),
    );
    const failedOut1 = join(dir, 'fail1.pdf');
    await expect(stampPdfx4(buildOptions(xrefStmPath, failedOut1))).rejects.toThrow('/XRefStm');
    expect(existsSync(failedOut1)).toBe(false);

    const encryptPath = join(dir, 'encrypt.pdf');
    await writeFile(
      encryptPath,
      Buffer.from(`${original.slice(0, idx)}trailer\n<< /Encrypt 10 0 R ${original.slice(idx + 'trailer\n<<'.length)}`, 'latin1'),
    );
    const failedOut2 = join(dir, 'fail2.pdf');
    await expect(stampPdfx4(buildOptions(encryptPath, failedOut2))).rejects.toThrow('/Encrypt');
    expect(existsSync(failedOut2)).toBe(false);
  });

  it('모든 사용 중 xref 오프셋이 해당 번호의 `N 0 obj`를 가리킨다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    await stampPdfx4(buildOptions(inputPath, outputPath));
    const bytes = await readFile(outputPath);
    const entries = parseXrefEntries(bytes.toString('latin1'));
    for (const [objNum, entry] of entries) {
      if (entry.type !== 'n') continue;
      const head = bytes.subarray(entry.offset, entry.offset + 24).toString('latin1');
      expect(head.startsWith(`${objNum} 0 obj`)).toBe(true);
      expect(entry.gen).toBe(0);
    }
  });

  it('카탈로그보다 앞/뒤에 Info가 있어도 정상 처리하고 기존 Info를 free로 표시한다', async () => {
    for (const infoBeforeCatalog of [true, false]) {
      const dir = await tempDir();
      const inputPath = join(dir, 'min.pdf');
      await writeFile(inputPath, buildMinimalPdf(infoBeforeCatalog));
      const outputPath = join(dir, 'out.pdf');
      await stampPdfx4(buildOptions(inputPath, outputPath));

      const bytes = await readFile(outputPath);
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(1);
      const entries = parseXrefEntries(bytes.toString('latin1'));
      const oldInfoNum = infoBeforeCatalog ? 1 : 4;
      const pageNum = infoBeforeCatalog ? 4 : 3;
      expect(entries.get(oldInfoNum)?.type).toBe('f');
      expect(entries.get(pageNum)?.type).toBe('n');
      for (const [objNum, entry] of entries) {
        if (entry.type !== 'n') continue;
        expect(bytes.subarray(entry.offset, entry.offset + 24).toString('latin1').startsWith(`${objNum} 0 obj`)).toBe(true);
      }
    }
  });

  it('다른 객체가 기존 트레일러 /Info를 참조하면 free로 표시하지 않고 유지한다', async () => {
    const dir = await tempDir();
    const header = '%PDF-1.7\n%\xE2\xE3\xCF\xD3\n';
    const objs = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Note 4 0 R >>\nendobj\n',
      '4 0 obj\n<< /Producer (old) >>\nendobj\n',
    ];
    let pos = Buffer.byteLength(header, 'latin1');
    const offsets: number[] = [];
    for (const o of objs) {
      offsets.push(pos);
      pos += Buffer.byteLength(o, 'latin1');
    }
    const pdf = `${header}${objs.join('')}xref\n0 5\n${FREE_XREF_ENTRY}${offsets.map(formatClassicXrefEntry).join('')}trailer\n<< /Size 5 /Root 1 0 R /Info 4 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
    const inputPath = join(dir, 'info-referenced.pdf');
    const outputPath = join(dir, 'out.pdf');
    await writeFile(inputPath, Buffer.from(pdf, 'latin1'));
    await stampPdfx4(buildOptions(inputPath, outputPath));

    const bytes = await readFile(outputPath);
    const entries = parseXrefEntries(bytes.toString('latin1'));
    const oldInfoEntry = entries.get(4);
    expect(oldInfoEntry?.type).toBe('n');
    expect(bytes.subarray(oldInfoEntry?.offset ?? 0, (oldInfoEntry?.offset ?? 0) + 24).toString('latin1').startsWith('4 0 obj')).toBe(true);
  });

  it('카탈로그 직전 객체가 공백 없이 끝나면 개행 패딩(beforeCatalogPad = 1)을 넣고 모든 xref 오프셋을 유지한다', async () => {
    const dir = await tempDir();
    const header = '%PDF-1.7\n%\xE2\xE3\xCF\xD3\n';
    const obj1 = '1 0 obj\n<< /Producer (old) >>\nendobj'; // NO trailing whitespace before object 2
    const obj2 = '2 0 obj\n<< /Type /Catalog /Pages 3 0 R >>\nendobj\n';
    const obj3 = '3 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n';
    const obj4 = '4 0 obj\n<< /Type /Page /Parent 3 0 R /MediaBox [0 0 100 100] /Contents 5 0 R >>\nendobj\n';
    const obj5 = '5 0 obj\n<< /Length 4 >>\nstream\nq Q\nendstream\nendobj\n';
    const off1 = Buffer.byteLength(header, 'latin1');
    const off2 = off1 + Buffer.byteLength(obj1, 'latin1');
    const off3 = off2 + Buffer.byteLength(obj2, 'latin1');
    const off4 = off3 + Buffer.byteLength(obj3, 'latin1');
    const off5 = off4 + Buffer.byteLength(obj4, 'latin1');
    const xrefStart = off5 + Buffer.byteLength(obj5, 'latin1');
    const pdf = `${header}${obj1}${obj2}${obj3}${obj4}${obj5}xref\n0 6\n${FREE_XREF_ENTRY}${[off1, off2, off3, off4, off5].map(formatClassicXrefEntry).join('')}trailer\n<< /Size 6 /Root 2 0 R /Info 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    const inputPath = join(dir, 'no-ws-before-catalog.pdf');
    await writeFile(inputPath, Buffer.from(pdf, 'latin1'));
    const outputPath = join(dir, 'out.pdf');
    await stampPdfx4(buildOptions(inputPath, outputPath));

    const bytes = await readFile(outputPath);
    const outDoc = await PDFDocument.load(bytes);
    expect(outDoc.getPageCount()).toBe(1);
    const entries = parseXrefEntries(bytes.toString('latin1'));
    expect(entries.get(1)?.type).toBe('f');
    for (const [objNum, entry] of entries) {
      if (entry.type !== 'n') continue;
      expect(bytes.subarray(entry.offset, entry.offset + 24).toString('latin1').startsWith(`${objNum} 0 obj`)).toBe(true);
    }
    // Verify newline separator was inserted right after object 1's 'endobj'
    const text = bytes.toString('latin1');
    const endIdx = text.indexOf('endobj');
    expect(text[endIdx + 'endobj'.length]).toBe('\n');
  });

  it('메타데이터 스트림에 /Filter가 없고 ICC·XMP 바이트가 입력과 완전히 동일하다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    const options = buildOptions(inputPath, outputPath);
    await stampPdfx4(options);
    const bytes = await readFile(outputPath);
    const doc = await PDFDocument.load(bytes);
    const metadata = doc.catalog.lookup(PDFName.of('Metadata'));
    expect(metadata).toBeInstanceOf(PDFRawStream);
    if (metadata instanceof PDFRawStream) {
      expect(metadata.dict.get(PDFName.of('Filter'))).toBeUndefined();
      expect(Buffer.from(metadata.contents).equals(Buffer.from(options.xmpMetadata))).toBe(true);
    }
    const ois = doc.catalog.lookup(PDFName.of('OutputIntents'), PDFArray);
    const oi = ois.lookup(0, PDFDict);
    const iccStream = oi.lookup(PDFName.of('DestOutputProfile'));
    expect(iccStream).toBeInstanceOf(PDFRawStream);
    if (iccStream instanceof PDFRawStream) {
      expect(Buffer.from(iccStream.contents).equals(Buffer.from(ICC_BYTES))).toBe(true);
    }
    expect(bytes.toString('latin1')).toContain('/OutputConditionIdentifier (JC200103)');
  });

  it('입력에 /Prev가 있으면 실패한다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const original = await readFile(inputPath, 'latin1');
    const idx = original.lastIndexOf('trailer');
    const prevAdded = `${original.slice(0, idx)}trailer\n<< /Prev 10 ${original.slice(idx + 'trailer\n<<'.length)}`;
    const prevPath = join(dir, 'prev.pdf');
    await writeFile(prevPath, Buffer.from(prevAdded, 'latin1'));
    await expect(stampPdfx4(buildOptions(prevPath, join(dir, 'out.pdf')))).rejects.toThrow('/Prev');
  });

  it('xref 스트림 입력은 실패한다', async () => {
    const dir = await tempDir();
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([100, 100]);
    const bytes = await pdfDoc.save();
    const inputPath = join(dir, 'objstm.pdf');
    await writeFile(inputPath, bytes);
    await expect(stampPdfx4(buildOptions(inputPath, join(dir, 'out.pdf')))).rejects.toThrow('useObjectStreams: false');
  });

  it('10MB 더미 스트림을 포함한 입력의 바이트를 그대로 복사한다', async () => {
    const dir = await tempDir();
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([100, 100]);
    const payload = Buffer.alloc(10 * 1024 * 1024, 0x41);
    pdfDoc.context.register(pdfDoc.context.stream(payload));
    const bytes = await pdfDoc.save({ useObjectStreams: false });
    const inputPath = join(dir, 'big.pdf');
    await writeFile(inputPath, bytes);
    const outputPath = join(dir, 'out.pdf');
    await stampPdfx4(buildOptions(inputPath, outputPath));

    const outHandle = await open(outputPath, 'r');
    try {
      const xref = await readClassicXrefStreaming(outHandle);
      let foundDummy = false;
      for (const [objNum, offset] of xref.offsets) {
        const prefix = await readObjectPrefix(outHandle, xref, objNum);
        if (prefix.streamStart === undefined) continue;
        const headerText = prefix.buf.toString('latin1', 0, prefix.bodyStart + prefix.streamStart);
        if (!headerText.includes(`/Length ${payload.length}`)) continue;
        expect(headerText.startsWith(`${objNum} 0 obj`)).toBe(true);
        const dataStart = await readStreamDataStart(outHandle, prefix);
        const chunkSize = 1024 * 1024;
        for (let pos = 0; pos < payload.length; pos += chunkSize) {
          const readLen = Math.min(chunkSize, payload.length - pos);
          const chunk = await readExact(outHandle, readLen, dataStart + pos);
          expect(chunk.equals(payload.subarray(pos, pos + readLen))).toBe(true);
        }
        foundDummy = true;
        break;
      }
      expect(foundDummy).toBe(true);
    } finally {
      await outHandle.close();
    }
  });

  it('mergePdfs 병합 산출물 형태도 스탬프할 수 있다', async () => {
    const dir = await tempDir();
    const chunk1 = await createPdf(dir, 'c1.pdf');
    const chunk2 = await createPdf(dir, 'c2.pdf');
    const mergedPath = join(dir, 'merged.pdf');
    await mergePdfs({ inputPaths: [chunk1, chunk2], outputPath: mergedPath });
    const outputPath = join(dir, 'out.pdf');
    await stampPdfx4(buildOptions(mergedPath, outputPath));
    const mergedDoc = await PDFDocument.load(await readFile(mergedPath));
    const outDoc = await PDFDocument.load(await readFile(outputPath));
    expect(outDoc.getPageCount()).toBe(mergedDoc.getPageCount());
  });

  it('미등록 OutputIntent(/Info 기록, /RegistryName 생략), outputCondition 생략, objNum>=size, /Pages 누락, 부분 출력 정리를 검증한다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outUnreg = join(dir, 'unreg.pdf');
    await stampPdfx4(buildOptions(inputPath, outUnreg, {
      outputIntent: {
        outputConditionIdentifier: 'CustomPrintCond',
        info: 'Custom print condition description',
        iccProfile: ICC_BYTES,
      },
    }));
    const unregText = (await readFile(outUnreg)).toString('latin1');
    expect(unregText).toContain('/Info (Custom print condition description)');
    expect(unregText).not.toContain('/RegistryName');
    expect(unregText).not.toContain('/OutputCondition ');

    // objNum >= /Size rejected
    const badSizePdf = [
      '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n',
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n',
    ];
    const bodyText = badSizePdf.join('');
    const off1 = Buffer.byteLength(badSizePdf[0] ?? '', 'latin1');
    const off2 = off1 + Buffer.byteLength(badSizePdf[1] ?? '', 'latin1');
    const xrefStart = Buffer.byteLength(bodyText, 'latin1');
    const badSizePath = join(dir, 'bad-size.pdf');
    await writeFile(
      badSizePath,
      Buffer.from(
        `${bodyText}xref\n0 3\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(off1)}${formatClassicXrefEntry(off2)}trailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`,
        'latin1',
      ),
    );
    const badSizeOut = join(dir, 'bad-size-out.pdf');
    await expect(stampPdfx4(buildOptions(badSizePath, badSizeOut))).rejects.toThrow('not below trailer /Size');
    expect(existsSync(badSizeOut)).toBe(false);

    // Catalog missing /Pages rejected
    const noPagesBody = '1 0 obj\n<< /Type /Catalog >>\nendobj\n';
    const noPagesHeader = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
    const noPagesXref = noPagesHeader.length + noPagesBody.length;
    const noPagesPath = join(dir, 'no-pages.pdf');
    await writeFile(
      noPagesPath,
      Buffer.from(
        `${noPagesHeader}${noPagesBody}xref\n0 2\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(noPagesHeader.length)}trailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n${noPagesXref}\n%%EOF\n`,
        'latin1',
      ),
    );
    const noPagesOut = join(dir, 'no-pages-out.pdf');
    await expect(stampPdfx4(buildOptions(noPagesPath, noPagesOut))).rejects.toThrow('gen-0 /Pages reference');
    expect(existsSync(noPagesOut)).toBe(false);

    // M-2: Catalog object that is a stream is rejected
    const streamCatBody = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Length 2 >>\nstream\nhi\nendstream\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n';
    const scOff1 = noPagesHeader.length;
    const scOff2 = scOff1 + '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Length 2 >>\nstream\nhi\nendstream\nendobj\n'.length;
    const scXref = noPagesHeader.length + streamCatBody.length;
    const streamCatPath = join(dir, 'stream-cat.pdf');
    await writeFile(
      streamCatPath,
      Buffer.from(
        `${noPagesHeader}${streamCatBody}xref\n0 3\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(scOff1)}${formatClassicXrefEntry(scOff2)}trailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n${scXref}\n%%EOF\n`,
        'latin1',
      ),
    );
    await expect(stampPdfx4(buildOptions(streamCatPath, join(dir, 'stream-cat-out.pdf')))).rejects.toThrow('must not be a stream');

    // L-10: Providing both registryName and info omits /Info from OutputIntent dict
    const bothOiOut = join(dir, 'both-oi.pdf');
    await stampPdfx4({
      ...buildOptions(inputPath, bothOiOut),
      outputIntent: {
        ...OUTPUT_INTENT,
        info: 'Should be omitted when registryName is present',
      },
    });
    const bothOiText = (await readFile(bothOiOut)).toString('latin1');
    expect(bothOiText).toContain('/RegistryName (http://www.color.org)');
    expect(bothOiText).not.toContain('Should be omitted when registryName is present');

    // Write failure (outputPath is an existing directory) fails explicitly with EISDIR
    await expect(stampPdfx4(buildOptions(inputPath, dir))).rejects.toMatchObject({ code: 'EISDIR' });

    // Mid-write failure unlinks the temp file and preserves any pre-existing outputPath
    const midFailOut = join(dir, 'mid-fail.pdf');
    await writeFile(midFailOut, 'SENTINEL_BYTES');
    fsWriteFault.failAfterWrites = 1;
    try {
      await expect(stampPdfx4(buildOptions(inputPath, midFailOut))).rejects.toThrow('Simulated mid-write disk error');
    } finally {
      fsWriteFault.failAfterWrites = null;
    }
    expect((await readFile(midFailOut)).toString('latin1')).toBe('SENTINEL_BYTES');

    // Non-existent target also leaves no partial file or temp file behind
    const midFailNew = join(dir, 'mid-fail-new.pdf');
    fsWriteFault.failAfterWrites = 1;
    try {
      await expect(stampPdfx4(buildOptions(inputPath, midFailNew))).rejects.toThrow('Simulated mid-write disk error');
    } finally {
      fsWriteFault.failAfterWrites = null;
    }
    expect(existsSync(midFailNew)).toBe(false);

    // Dangling /Outlines reference in Catalog is rejected
    const baseText = (await readFile(inputPath)).toString('latin1');
    const withDanglingOutlines = baseText.replace('/Type /Catalog', '/Type /Catalog /Outlines 99 0 R');
    const danglingIn = join(dir, 'dangling-outlines.pdf');
    const danglingOut = join(dir, 'dangling-outlines-out.pdf');
    await writeFile(danglingIn, Buffer.from(withDanglingOutlines, 'latin1'));
    await expect(stampPdfx4(buildOptions(danglingIn, danglingOut))).rejects.toThrow();
  });
});

describe('stampPdfx4 — formatPdfDateUtc', () => {
  it('유효한 Date를 PDF 날짜 문자열로 변환한다', () => {
    expect(formatPdfDateUtc(new Date('2026-12-24T03:04:05Z'))).toBe('D:20261224030405Z');
  });

  it('유효하지 않은 Date와 범위 초과 연도는 거부한다', () => {
    expect(() => formatPdfDateUtc(new Date('not-a-date'))).toThrow('PDF date is invalid');
    expect(() => formatPdfDateUtc(new Date('+010000-01-01T00:00:00Z'))).toThrow('year out of range');
  });
});

describe('stampPdfx4 — assertValidPdfx4OutputIntent', () => {
  const withIntent = (overrides: Partial<Pdfx4OutputIntent>): Pdfx4OutputIntent => ({
    ...OUTPUT_INTENT,
    ...overrides,
  });

  const flipDeviceClass = (deviceClass: string): Uint8Array => {
    const copy = new Uint8Array(ICC_BYTES);
    Buffer.from(deviceClass, 'latin1').forEach((byte, i) => { copy[12 + i] = byte; });
    return copy;
  };

  it('올바른 OutputIntent는 ICC 검사 결과를 반환한다', () => {
    const info = assertValidPdfx4OutputIntent(OUTPUT_INTENT);
    expect(info.isPdfx4CmykOutputProfile).toBe(true);
    expect(validateRegistryOutputConditionIdentifier('JC200103')).toBe(true);
    expect(validateRegistryOutputConditionIdentifier('FOGRA39L')).toBe(false);
    expect(validateRegistryOutputConditionIdentifier('')).toBe(false);
    expect(validateRegistryOutputConditionIdentifier('   ')).toBe(false);
  });

  it('빈 outputConditionIdentifier는 거부한다', () => {
    expect(() => assertValidPdfx4OutputIntent(withIntent({ outputConditionIdentifier: '   ' }))).toThrow('must not be empty');
  });

  it('잘못된 registryName은 거부한다', () => {
    expect(() => assertValidPdfx4OutputIntent(
      withIntent({ registryName: 'http://example.com' as 'http://www.color.org' }),
    )).toThrow('registryName must be');
  });

  it('공백·.icc·FOGRA+L 식별자는 ICC 레지스트리 참조 이름이 아니므로 거부한다', () => {
    expect(() => assertValidPdfx4OutputIntent(withIntent({ outputConditionIdentifier: 'JC 2001' }))).toThrow('registry reference name');
    expect(() => assertValidPdfx4OutputIntent(withIntent({ outputConditionIdentifier: 'JC2001.icc' }))).toThrow('registry reference name');
    expect(() => assertValidPdfx4OutputIntent(withIntent({ outputConditionIdentifier: 'JC2001.ICM' }))).toThrow('registry reference name');
    expect(() => assertValidPdfx4OutputIntent(withIntent({ outputConditionIdentifier: 'FOGRA39L' }))).toThrow('registry reference name');
  });

  it('registryName이 없으면 info가 필수다', () => {
    const noRegistryNoInfo: Pdfx4OutputIntent = {
      outputConditionIdentifier: 'JC200103',
      iccProfile: ICC_BYTES,
    };
    expect(() => assertValidPdfx4OutputIntent(noRegistryNoInfo)).toThrow('info is required');
    const emptyInfo: Pdfx4OutputIntent = {
      outputConditionIdentifier: 'JC200103',
      info: ' ',
      iccProfile: ICC_BYTES,
    };
    expect(() => assertValidPdfx4OutputIntent(emptyInfo)).toThrow('info is required');
    const withInfo: Pdfx4OutputIntent = {
      outputConditionIdentifier: 'JC200103',
      info: 'Some print condition',
      iccProfile: ICC_BYTES,
    };
    expect(assertValidPdfx4OutputIntent(withInfo).isPdfx4CmykOutputProfile).toBe(true);
  });

  it('prtr가 아닌 ICC 프로파일은 거부하며 오류 문구가 요구 색공간을 포함한다', () => {
    expect(() => assertValidPdfx4OutputIntent(withIntent({ iccProfile: flipDeviceClass('mntr') }))).toThrow(/prtr\/CMYK/);
    expect(() => assertValidPdfx4OutputIntent(withIntent({ iccProfile: flipDeviceClass('spac') }))).toThrow(/prtr\/CMYK/);
    expect(() =>
      assertValidPdfx4OutputIntent(
        withIntent({ iccProfile: new Uint8Array(makeMinimalIcc('mntr', 'RGB ')) }),
      ),
    ).toThrow(/prtr\/RGB/);
  });
});


describe('PX4-F1: Catalog serialization integrity', () => {
  it('encodes PDF names/strings/numbers without exponent notation or delimiter corruption', () => {
    expect(encodePdfName('A B#/C')).toBe('A#20B#23#2FC');
    expect(encodePdfName('A#20B')).toBe('A#2320B');
    expect(encodePdfString(Buffer.from('(a)', 'latin1'))).toBe('(\\(a\\))');
    expect(encodePdfString(Buffer.from([0x61, 0x0d, 0x62]))).toBe('<610D62>');
    expect(encodePdfString(Buffer.from([0xfe, 0xff, 0x00, 0x41]))).toBe('<FEFF0041>');
    expect(encodePdfNumber(1e-7)).toBe('0.0000001');
    expect(encodePdfNumber(0.0000001)).toBe('0.0000001');
    expect(encodePdfNumber(Number.NaN)).toBeUndefined();
    expect(encodePdfNumber(Number.POSITIVE_INFINITY)).toBeUndefined();
  });

  it('미참조 구 Catalog /Metadata 스트림을 xref에서 free로 제외하고 새 비압축 Metadata만 남긴다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'old-metadata.pdf');
    const outputPath = join(dir, 'out.pdf');
    const inputDoc = await PDFDocument.create();
    const page = inputDoc.addPage([100, 100]);
    page.setTrimBox(0, 0, 100, 100);
    page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const oldMetaRef = inputDoc.context.register(
      inputDoc.context.flateStream(Buffer.from('<x:xmpmeta/>', 'latin1'), {
        Type: 'Metadata',
        Subtype: 'XML',
      }),
    );
    inputDoc.catalog.set(PDFName.of('Metadata'), oldMetaRef);
    const oldMetaNum = Number.parseInt(oldMetaRef.toString(), 10);
    await writeFile(inputPath, await inputDoc.save({ useObjectStreams: false }));

    await stampPdfx4(buildOptions(inputPath, outputPath));

    const bytes = await readFile(outputPath);
    const entries = parseXrefEntries(bytes.toString('latin1'));
    expect(entries.get(oldMetaNum)?.type).toBe('f');

    const outDoc = await PDFDocument.load(bytes, { updateMetadata: false });
    const newMetadata = outDoc.catalog.lookup(PDFName.of('Metadata'));
    expect(newMetadata).toBeInstanceOf(PDFRawStream);
    if (newMetadata instanceof PDFRawStream) {
      expect(newMetadata.dict.get(PDFName.of('Type'))).toBe(PDFName.of('Metadata'));
      expect(newMetadata.dict.get(PDFName.of('Subtype'))).toBe(PDFName.of('XML'));
      expect(newMetadata.dict.get(PDFName.of('Filter'))).toBeUndefined();
    }

    const report = await validatePdfx4(outputPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('discards nested dangling/non-zero-gen Catalog refs and round-trips special strings/names/numbers', async () => {
    const dir = await tempDir();
    const header = '%PDF-1.7\n%\xE2\xE3\xCF\xD3\n';
    const objects = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [999 0 R] /D << /Name (Bad) >> >> /MarkInfo << /Bad 1 1 R >> /Lang <FEFF0061000D006200> /ViewerPreferences << /A#20B#23#2FC#2F 1 /X /A#20B#23#2F >> /PageLabels << /Nums [0 << /S /j /St 0.0000001 >>] >> >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n',
      '4 0 obj\n<< /Producer (old) >>\nendobj\n',
    ];
    let pos = Buffer.byteLength(header, 'latin1');
    const offsets: number[] = [];
    for (const obj of objects) {
      offsets.push(pos);
      pos += Buffer.byteLength(obj, 'latin1');
    }
    const pdf = `${header}${objects.join('')}xref\n0 5\n${FREE_XREF_ENTRY}${offsets.map(formatClassicXrefEntry).join('')}trailer\n<< /Size 5 /Root 1 0 R /Info 4 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
    const inputPath = join(dir, 'special-catalog.pdf');
    const outputPath = join(dir, 'out.pdf');
    await writeFile(inputPath, Buffer.from(pdf, 'latin1'));
    await stampPdfx4(buildOptions(inputPath, outputPath));

    const outputText = (await readFile(outputPath)).toString('latin1');
    expect(outputText).not.toContain('/OCProperties');
    expect(outputText).not.toContain('/MarkInfo');
    expect(outputText).toContain('/Lang <FEFF0061000D006200>');
    expect(outputText).toContain('/ViewerPreferences << /A#20B#23#2FC#2F 1 /X /A#20B#23#2F >>');
    expect(outputText).toContain('/PageLabels << /Nums [0 << /S /j /St 0.0000001 >>] >>');
    expect(outputText).not.toContain('1e-7');
    const doc = await PDFDocument.load(await readFile(outputPath));
    expect(doc.getPageCount()).toBe(1);
  });
});

describe('EX-13: PDF/X-4p /DestOutputProfileRef 스탬프', () => {
  const makePdf4pOptions = (
    inputPath: string,
    outputPath: string,
    outputIntent: Pdfx4OutputIntent = OUTPUT_INTENT,
    refOverrides: Partial<NonNullable<StampPdfx4Options['externalProfileRef']>> = {},
  ): StampPdfx4Options => {
    const info = inspectIccProfile(outputIntent.iccProfile);
    const externalProfileRef = {
      profileName: 'Test CMYK Profile',
      profileCs: 'CMYK' as const,
      checkSumHex: info.md5Hex,
      iccVersionHex: Buffer.from(info.iccVersionBytes).toString('hex'),
      urls: ['https://example.com/profile.icc'],
      ...refOverrides,
    };
    return buildOptions(inputPath, outputPath, {
      xmpMetadata: buildPdfx4XmpMetadata({
        title: 'title',
        producer: 'publix',
        creatorTool: 'publix-test',
        documentId: '12345678-1234-4123-8123-123456789abc',
        createdAt: STAMPED_AT,
        gtsPdfxVersion: 'PDF/X-4p',
      }),
      conformance: 'PDF/X-4p',
      externalProfileRef,
    });
  };

  it('embeds /DestOutputProfileRef, omits /DestOutputProfile, and writes Info/XMP PDF/X-4p', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    const info = inspectIccProfile(OUTPUT_INTENT.iccProfile);
    await stampPdfx4(makePdf4pOptions(inputPath, outputPath));
    const bytes = await readFile(outputPath);
    const text = bytes.toString('latin1');
    expect(text).toContain('/GTS_PDFXVersion (PDF/X-4p)');
    expect(text).toContain('/DestOutputProfileRef');
    expect(text).not.toMatch(/\/OutputIntents[\s\S]*?\/DestOutputProfile \d+ 0 R/);
    expect(text).toContain('/ProfileName (Test CMYK Profile)');
    expect(text).toContain('/ProfileCS (CMYK)');
    expect(text).toContain(`/CheckSum <${info.md5Hex.toUpperCase()}>`);
    expect(text).toContain(`/ICCVersion <${Buffer.from(info.iccVersionBytes).toString('hex').toUpperCase()}>`);
    expect(text).toContain('/Type /Filespec /FS /URL /F (https://example.com/profile.icc)');
    const doc = await PDFDocument.load(bytes);
    const oi = doc.catalog.lookup(PDFName.of('OutputIntents'), PDFArray).lookup(0, PDFDict);
    expect(oi.get(PDFName.of('DestOutputProfile'))).toBeUndefined();
    const ref = oi.lookup(PDFName.of('DestOutputProfileRef'), PDFDict);
    expect(ref.get(PDFName.of('ProfileName'))?.toString()).toContain('Test CMYK Profile');
    expect(ref.lookup(PDFName.of('URLs'), PDFArray).size()).toBe(1);
  });

  it('serializes non-ASCII URL FileSpec /F as ASCII percent-encoded href (EX-H10)', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'in.pdf');
    const validDoc = await PDFDocument.create();
    const validPage = validDoc.addPage([100, 100]);
    validPage.setTrimBox(0, 0, 100, 100);
    validPage.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    await writeFile(inputPath, await validDoc.save({ useObjectStreams: false }));
    const outputPath = join(dir, 'out.pdf');
    await stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, {
      urls: ['https://example.com/프로필.icc'],
    }));
    const text = (await readFile(outputPath)).toString('latin1');
    expect(text).not.toContain('/F <FEFF');
    expect(text).toContain('/Type /Filespec /FS /URL /F (https://example.com/%ED%94%84%EB%A1%9C%ED%95%84.icc)');
    const report = await validatePdfx4(outputPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('rejects missing/invalid externalProfileRef and checksum mismatch', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    const missing = buildOptions(inputPath, outputPath, { conformance: 'PDF/X-4p' });
    await expect(stampPdfx4(missing)).rejects.toThrow('externalProfileRef is required for PDF/X-4p conformance');

    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { checkSumHex: '0'.repeat(32) })))
      .rejects.toThrow('CheckSum mismatch');
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { checkSumHex: 'abc' })))
      .rejects.toThrow('32 hex characters');
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { profileName: '  ' })))
      .rejects.toThrow('profileName must not be empty');
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { profileCs: 'LAB ' as 'CMYK' })))
      .rejects.toThrow('profileCs');
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { iccVersionHex: 'xyz' })))
      .rejects.toThrow('8 hex characters');
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { urls: [] })))
      .rejects.toThrow('at least one URL');
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { urls: ['ftp://example.com/a.icc'] })))
      .rejects.toThrow('http:// or https://');
  });

  it('rejects profileCs/ICCVersion mismatches, invalid ICC major versions, and whitespace URLs (EX-F09)', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { profileCs: 'RGB ' as 'CMYK' })))
      .rejects.toThrow(/profileCs mismatch/);
    const info = inspectIccProfile(OUTPUT_INTENT.iccProfile);
    const actualHex = Buffer.from(info.iccVersionBytes).toString('hex');
    const mismatchedVersion = `02${actualHex.slice(2) === '000000' ? '010000' : '000000'}`;
    expect(mismatchedVersion.toLowerCase()).not.toBe(actualHex.toLowerCase());
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { iccVersionHex: mismatchedVersion })))
      .rejects.toThrow(/ICCVersion mismatch/);
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { iccVersionHex: '00100000' })))
      .rejects.toThrow(/major version must be 1\.\.4/);
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { iccVersionHex: '05000000' })))
      .rejects.toThrow(/major version must be 1\.\.4/);
    await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { urls: ['https://example.com/a b.icc'] })))
      .rejects.toThrow('http:// or https://');
    for (const invalidUrl of ['https://x', 'https://']) {
      await expect(stampPdfx4(makePdf4pOptions(inputPath, outputPath, OUTPUT_INTENT, { urls: [invalidUrl] })))
        .rejects.toThrow(/valid http:\/\/ or https:\/\/ URL/);
    }
  });
});
