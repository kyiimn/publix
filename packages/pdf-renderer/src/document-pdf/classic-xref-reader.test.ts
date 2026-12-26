import { link, mkdtemp, open, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FileHandle } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { parseChunkXref, mergePdfs } from './merge-pdfs.js';
import {
  assertClassicTrailer,
  assertStreamEndBoundary,
  copyFileRange,
  findLastStartxrefOffset,
  formatClassicXrefEntry,
  formatClassicXrefTable,
  FREE_XREF_ENTRY,
  getObjectExtentEnd,
  isSameFile,
  MAX_CLASSIC_XREF_OFFSET,
  parseClassicXrefFromBuffer,
  parseTrailerSection,
  parseTrailerTokens,
  parseXrefTable,
  readClassicXrefFromPath,
  readClassicXrefStreaming,
  readExact,
  readObjectPrefix,
  skipStreamEol,
  writeExact,
  type ClassicXrefInfo,
} from './classic-xref-reader.js';
import { isPdfWhitespaceCode } from './xref-tokenizer.js';

const outputDirs: string[] = [];

afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const createTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'xref-reader-'));
  outputDirs.push(dir);
  return dir;
};

const createPdfFile = async (pageWidths: number[]): Promise<string> => {
  const pdfDoc = await PDFDocument.create();
  for (const width of pageWidths) {
    const page = pdfDoc.addPage([width, 100]);
    page.drawRectangle({ x: 1, y: 1, width: 5, height: 5 });
  }
  const bytes = await pdfDoc.save({ useObjectStreams: false });
  const dir = await createTempDir();
  const filePath = join(dir, `sample-${pageWidths.join('-')}.pdf`);
  await writeFile(filePath, bytes);
  return filePath;
};

const readWithHandle = async (filePath: string): Promise<ClassicXrefInfo> => {
  const handle = await open(filePath, 'r');
  try {
    return await readClassicXrefStreaming(handle);
  } finally {
    await handle.close();
  }
};

describe('classic-xref-reader — 스트리밍 클래식 xref 파서', () => {
  it('pdf-lib 파일을 parseChunkXref와 readClassicXrefStreaming으로 읽은 결과가 같다', async () => {
    const filePath = await createPdfFile([200, 210]);
    const bytes = await readFile(filePath);
    const inline = parseChunkXref(bytes);
    const streamed = await readWithHandle(filePath);

    expect(streamed.offsets).toEqual(inline.offsets);
    expect(streamed.sortedOffsets).toEqual(inline.sortedOffsets);
    expect(streamed.xrefStart).toBe(inline.xrefStart);
    expect(streamed.rootNum).toBe(inline.rootNum);
    expect(streamed.infoNum).toBe(inline.infoNum);
    expect(streamed.size).toBeGreaterThan(0);
  });

  it('mergePdfs 병합 산출물도 스트리밍으로 읽힌다', async () => {
    const chunk1 = await createPdfFile([100]);
    const chunk2 = await createPdfFile([110]);
    const dir = await createTempDir();
    const mergedPath = join(dir, 'merged.pdf');
    await mergePdfs({ inputPaths: [chunk1, chunk2], outputPath: mergedPath });

    const streamed = await readWithHandle(mergedPath);
    const inline = parseChunkXref(await readFile(mergedPath));
    expect(streamed.offsets).toEqual(inline.offsets);
    expect(streamed.size).toBe(inline.offsets.size + 1);
    expect(streamed.trailerBytes.toString('latin1')).toContain('/Root');
  });

  it('xref 스트림 입력은 거부한다', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([100, 100]);
    const bytes = await pdfDoc.save();
    const dir = await createTempDir();
    const filePath = join(dir, 'objstm.pdf');
    await writeFile(filePath, bytes);

    await expect(readWithHandle(filePath)).rejects.toThrow('useObjectStreams: false');
  });

  it('formatClassicXrefTable은 ISO 32000-1 §7.5.4 자유 객체 연결 리스트와 입력 경계를 검증한다', () => {
    const table = formatClassicXrefTable(5, new Map([[1, 10], [3, 40]])).toString('latin1');
    const lines = table.slice(0, -1).split('\n');
    expect(lines).toEqual([
      'xref',
      '0 5',
      '0000000002 65535 f ',
      '0000000010 00000 n ',
      '0000000004 65535 f ',
      '0000000040 00000 n ',
      '0000000000 65535 f ',
    ]);
    expect(() => formatClassicXrefTable(0, new Map())).toThrow('size must be an integer >= 1');
    expect(() => formatClassicXrefTable(3, new Map([[3, 10]]))).toThrow('outside 1..2');
    expect(() => formatClassicXrefTable(3, new Map([[0, 10]]))).toThrow('outside 1..2');
  });

  it('assertClassicTrailer는 최상위 /Size를 반환하고 비참조 /Info와 비-0 gen /Info 오류를 구분한다', () => {
    const trailerBytes = Buffer.from('<< /Custom << /Size 999 >> /Size 3 /Root 1 0 R >>', 'latin1');
    const result = assertClassicTrailer(parseTrailerTokens(trailerBytes), trailerBytes);
    expect(result.size).toBe(3);

    const nonRefInfo = Buffer.from('<< /Size 2 /Root 1 0 R /Info 123 >>', 'latin1');
    expect(() => assertClassicTrailer(parseTrailerTokens(nonRefInfo), nonRefInfo))
      .toThrow('Trailer /Info must be an indirect reference');

    const badGenInfo = Buffer.from('<< /Size 2 /Root 1 0 R /Info 2 1 R >>', 'latin1');
    expect(() => assertClassicTrailer(parseTrailerTokens(badGenInfo), badGenInfo))
      .toThrow('Trailer /Info generation must be 0');
  });

  it('parseXrefTable은 gen 0 요구 옵션에서 비정상 gen을 거부한다', () => {
    const table = Buffer.from('xref\n0 2\n0000000000 65535 f \n0000000009 00001 n \ntrailer\n<< /Size 2 >>\n', 'latin1');
    expect(parseXrefTable(table, 0).get(1)).toBe(9);
    expect(() => parseXrefTable(table, 0, { requireGenZero: true })).toThrow('Non-zero object generation');
  });

  it('parseXrefTable은 다중 서브섹션, % 주석 트레일러 구분자, 잘못된 EOL 및 과대 entryCount를 검증한다', () => {
    const multi = Buffer.from(
      'xref\n0 1\n0000000000 65535 f \n2 2\n0000000015 00000 n \n0000000050 00000 n \ntrailer%comment\n<< /Size 4 /Root 2 0 R >>\n',
      'latin1',
    );
    const offsets = parseXrefTable(multi, 0, { requireGenZero: true, xrefStart: 100 });
    expect(offsets.get(2)).toBe(15);
    expect(offsets.get(3)).toBe(50);

    const badEol = Buffer.from('xref\n0 1\n0000000000 65535 f\n\ntrailer\n<< /Size 1 >>\n', 'latin1');
    expect(() => parseXrefTable(badEol, 0)).toThrow('Malformed xref entry EOL');

    const overflowCount = Buffer.from('xref\n0 999999\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\n', 'latin1');
    expect(() => parseXrefTable(overflowCount, 0)).toThrow('exceeds remaining bytes');

    const pastXref = Buffer.from('xref\n0 2\n0000000000 65535 f \n0000000200 00000 n \ntrailer\n<< /Size 2 >>\n', 'latin1');
    expect(() => parseXrefTable(pastXref, 0, { xrefStart: 150 })).toThrow('before xref start');
  });

  it('parseTrailerTokens는 /ID와 /Prev를 토큰으로 노출하고 assertClassicTrailer는 최상위 키만 검사한다', () => {
    const tokens = parseTrailerTokens(Buffer.from('<< /Size 4 /Root 1 0 R /ID [<aa> <bb>] /Prev 10 >>', 'latin1'));
    expect(tokens.some((token) => token.kind === 'name' && token.text === 'Prev')).toBe(true);
    expect(tokens.some((token) => token.kind === 'name' && token.text === 'ID')).toBe(true);

    // /Prev nested inside /Custom must NOT trigger unsupported trailer entry error
    const nested = Buffer.from('trailer\n<< /Size 2 /Root 1 0 R /Custom << /Prev 10 >> >>\nstartxref\n0\n%%EOF\n', 'latin1');
    const section = parseTrailerSection(nested, 0);
    expect(assertClassicTrailer(section.tokens, section.trailerBytes)).toEqual({
      rootNum: 1,
      infoNum: undefined,
      size: 2,
    });
    expect(section.startxrefIndex).toBe(nested.indexOf('startxref'));
  });

  it('parseXrefTable은 잘못된 항목 타입 문자와 object 0 in-use(n) 항목을 거부하고 xref 뒤 수평 공백(SP/HT)을 허용한다', () => {
    const table = Buffer.from('xref\n0 2\n0000000000 65535 f \n0000000009 00000 x \ntrailer\n<< /Size 2 >>\n', 'latin1');
    expect(() => parseXrefTable(table, 0)).toThrow('Malformed xref entry type');

    const obj0InUse = Buffer.from('xref\n0 1\n0000000009 00000 n \ntrailer\n<< /Size 1 >>\n', 'latin1');
    expect(() => parseXrefTable(obj0InUse, 0)).toThrow('Xref object 0 must be a free entry');

    const trailingWs = Buffer.from('xref \t\r\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\n', 'latin1');
    expect(parseXrefTable(trailingWs, 0).get(1)).toBe(9);
  });

  it('startxref가 파일 크기 밖·%%EOF 누락·후행 가비지·잘린 startxref·주석 내 startxref·비-PDF 헤더·과대 xref 섹션·비고정 폭 xref 항목을 검증한다', async () => {
    const dir = await createTempDir();
    const filePath = join(dir, 'bad.pdf');
    await writeFile(filePath, Buffer.from(
      '%PDF-1.6\n%\xE2\xE3\xCF\xD3\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 /Root 1 0 R >>\nstartxref\n999999\n%%EOF\n',
      'latin1',
    ));
    await expect(readWithHandle(filePath)).rejects.toThrow('outside the file');

    const obj1 = '1 0 obj\n<< /Type /Catalog >>\nendobj\n';
    const header = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
    const xrefOffset = header.length + obj1.length;

    // Missing %%EOF after the LAST non-comment startxref must fail (no fallback to an earlier startxref)
    const noEofPath = join(dir, 'no-eof.pdf');
    await writeFile(noEofPath, Buffer.from(
      `${header}${obj1}xref\n0 2\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(header.length)}trailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\nstartxref\n${xrefOffset}\n`,
      'latin1',
    ));
    await expect(readWithHandle(noEofPath)).rejects.toThrow('Missing %%EOF after startxref');

    // Truncated trailing startxref (no offset digits) must fail immediately
    const truncatedStartxrefPath = join(dir, 'truncated-startxref.pdf');
    await writeFile(truncatedStartxrefPath, Buffer.from(
      `${header}${obj1}xref\n0 2\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(header.length)}trailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\nstartxref\n`,
      'latin1',
    ));
    await expect(readWithHandle(truncatedStartxrefPath)).rejects.toThrow('Expected a number');

    // Non-whitespace bytes after %%EOF must fail
    const trailingGarbagePath = join(dir, 'trailing-garbage.pdf');
    await writeFile(trailingGarbagePath, Buffer.from(
      `${header}${obj1}xref\n0 2\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(header.length)}trailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\ngarbage`,
      'latin1',
    ));
    await expect(readWithHandle(trailingGarbagePath)).rejects.toThrow('Unexpected trailing bytes after %%EOF');

    // Commented-only startxref is ignored
    const commentStartxrefPath = join(dir, 'comment-startxref.pdf');
    await writeFile(commentStartxrefPath, Buffer.from(`${header}${obj1}% startxref 999\n`, 'latin1'));
    await expect(readWithHandle(commentStartxrefPath)).rejects.toThrow('Missing startxref');

    // fileSize < 5
    const tinyPath = join(dir, 'tiny.pdf');
    await writeFile(tinyPath, Buffer.from('%PD', 'latin1'));
    await expect(readWithHandle(tinyPath)).rejects.toThrow('missing %PDF- header');

    // non-%PDF- header
    const nonPdfPath = join(dir, 'non-pdf.pdf');
    await writeFile(nonPdfPath, Buffer.from('NOTPDF1234567890', 'latin1'));
    await expect(readWithHandle(nonPdfPath)).rejects.toThrow('missing %PDF- header');

    // xrefLength > MAX_XREF_SECTION_BYTES
    const hugeXrefPath = join(dir, 'huge-xref.pdf');
    const hugeHandle = await open(hugeXrefPath, 'w');
    await hugeHandle.write(Buffer.from('%PDF-1.6\n', 'latin1'));
    await hugeHandle.truncate(64 * 1024 * 1024 + 64);
    const tailBytes = Buffer.from('\nstartxref\n10\n%%EOF\n', 'latin1');
    await hugeHandle.write(tailBytes, 0, tailBytes.length, 64 * 1024 * 1024 + 64 - tailBytes.length);
    await hugeHandle.close();
    await expect(readWithHandle(hugeXrefPath)).rejects.toThrow('Xref section too large');

    // Non-fixed-width xref entry
    const nonFixedWidth = Buffer.from('xref\n0 1\n000000000 065535 f \ntrailer\n<< /Size 1 >>\n', 'latin1');
    expect(() => parseXrefTable(nonFixedWidth, 0)).toThrow('Malformed xref entry format');

    // Offset < 5 for in-use entry
    const lowOffset = Buffer.from('xref\n0 2\n0000000000 65535 f \n0000000002 00000 n \ntrailer\n<< /Size 2 >>\n', 'latin1');
    expect(() => parseXrefTable(lowOffset, 0)).toThrow('offset out of range');
  });

  it('중복 xref 항목을 허용(후행 덮어쓰기)하고 /Info gen≠0·트레일러 누락을 거부한다', async () => {
    const dupTable = Buffer.from(
      'xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \n1 1\n0000000050 00000 n \ntrailer\n<< /Size 2 /Root 1 0 R >>\n',
      'latin1',
    );
    expect(parseXrefTable(dupTable, 0).get(1)).toBe(50);

    const dir = await createTempDir();
    const badInfoPath = join(dir, 'bad-info-gen.pdf');
    const obj1 = '1 0 obj\n<< /Type /Catalog >>\nendobj\n';
    const header = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
    const xrefOffset = header.length + obj1.length;
    const xref = `xref\n0 2\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(header.length)}`;
    const trailer = `trailer\n<< /Size 2 /Root 1 0 R /Info 2 1 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    await writeFile(badInfoPath, Buffer.from(header + obj1 + xref + trailer, 'latin1'));
    await expect(readWithHandle(badInfoPath)).rejects.toThrow('generation');

    const badTrailerPath = join(dir, 'bad-trailer.pdf');
    const badTrailer = `trailer\n/Size 2\nstartxref\n${xrefOffset}\n%%EOF\n`;
    await writeFile(badTrailerPath, Buffer.from(header + obj1 + xref + badTrailer, 'latin1'));
    await expect(readWithHandle(badTrailerPath)).rejects.toThrow('Trailer dictionary is malformed');
  });

  it('readExact, writeExact, getObjectExtentEnd, skipStreamEol, formatClassicXrefEntry, FREE_XREF_ENTRY, isPdfWhitespaceCode가 계약대로 동작한다', async () => {
    const source = Buffer.from('abcdef');
    let readCalls = 0;
    const mockReadHandle = {
      read: async (buf: Buffer, offset: number, length: number, position: number) => {
        readCalls++;
        const chunkLen = Math.min(2, length, source.length - position);
        if (chunkLen <= 0) return { bytesRead: 0, buffer: buf };
        source.copy(buf, offset, position, position + chunkLen);
        return { bytesRead: chunkLen, buffer: buf };
      },
    } as unknown as FileHandle;
    const readResult = await readExact(mockReadHandle, 6, 0);
    expect(readResult.toString('latin1')).toBe('abcdef');
    expect(readCalls).toBe(3);
    await expect(readExact(mockReadHandle, 10, 0)).rejects.toThrow('Unexpected EOF');

    const written: Buffer[] = [];
    let writeCalls = 0;
    const mockWriteHandle = {
      write: async (buf: Buffer, offset: number, length: number) => {
        writeCalls++;
        const chunkLen = Math.min(2, length);
        written.push(Buffer.from(buf.subarray(offset, offset + chunkLen)));
        return { bytesWritten: chunkLen, buffer: buf };
      },
    } as unknown as FileHandle;
    const bytesWritten = await writeExact(mockWriteHandle, Buffer.from('12345'));
    expect(bytesWritten).toBe(5);
    expect(writeCalls).toBe(3);
    expect(Buffer.concat(written).toString('latin1')).toBe('12345');

    const extentSource = {
      offsets: new Map([[1, 10], [2, 30], [3, 60]]),
      sortedOffsets: [10, 30, 60],
      xrefStart: 100,
    };
    expect(getObjectExtentEnd(extentSource, 1)).toBe(30);
    expect(getObjectExtentEnd(extentSource, 2)).toBe(60);
    expect(getObjectExtentEnd(extentSource, 3)).toBe(100);
    expect(() => getObjectExtentEnd(extentSource, 99)).toThrow('not present');

    expect(skipStreamEol(Buffer.from('stream\nabc', 'latin1'), 0)).toBe(7);
    expect(skipStreamEol(Buffer.from('stream\r\nabc', 'latin1'), 0)).toBe(8);
    expect(() => skipStreamEol(Buffer.from('stream\rabc', 'latin1'), 0)).toThrow('CRLF or LF');
    expect(() => skipStreamEol(Buffer.from('stream', 'latin1'), 0)).toThrow('CRLF or LF');

    expect(FREE_XREF_ENTRY).toBe('0000000000 65535 f \n');
    expect(FREE_XREF_ENTRY.length).toBe(20);
    expect(formatClassicXrefEntry(42)).toBe('0000000042 00000 n \n');
    expect(() => formatClassicXrefEntry(-1)).toThrow('out of range');
    expect(() => formatClassicXrefEntry(MAX_CLASSIC_XREF_OFFSET + 1)).toThrow('out of range');
    expect(() => formatClassicXrefEntry(1.5)).toThrow('out of range');

    expect(isPdfWhitespaceCode(0x20)).toBe(true);
    expect(isPdfWhitespaceCode(0x00)).toBe(true);
    expect(isPdfWhitespaceCode(0x41)).toBe(false);
  });

  it('assertStreamEndBoundary, xrefABC, 중복 xref free, isSameFile, copyFileRange, readClassicXrefFromPath, parseClassicXrefFromBuffer를 검증한다', async () => {
    expect(() => assertStreamEndBoundary(Buffer.from('\nendstream\n', 'latin1'), 't')).not.toThrow();
    expect(() => assertStreamEndBoundary(Buffer.from('\r\nendstream\n', 'latin1'), 't')).not.toThrow();
    expect(() => assertStreamEndBoundary(Buffer.from('\rendstream', 'latin1'), 't')).not.toThrow();
    expect(() => assertStreamEndBoundary(Buffer.from('\nendstream%c', 'latin1'), 't')).not.toThrow();
    expect(() => assertStreamEndBoundary(Buffer.from('\nendstreamFOO', 'latin1'), 't')).toThrow('unexpected byte after endstream');
    expect(() => assertStreamEndBoundary(Buffer.from('\nendobj\n', 'latin1'), 't')).toThrow('endstream does not follow');

    // Non-EOL after 'xref' rejected
    const badXrefKeyword = Buffer.from('xrefABC\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\n', 'latin1');
    expect(() => parseXrefTable(badXrefKeyword, 0)).toThrow('classic xref table');

    // Duplicate xref entry marking previously in-use object as free removes it
    const dupFree = Buffer.from(
      'xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \n1 1\n0000000000 65535 f \ntrailer\n<< /Size 2 /Root 1 0 R >>\n',
      'latin1',
    );
    expect(parseXrefTable(dupFree, 0).has(1)).toBe(false);

    const dir = await createTempDir();
    const filePath = await createPdfFile([150]);
    const symPath = join(dir, 'sym.pdf');
    const hardPath = join(dir, 'hard.pdf');
    await symlink(filePath, symPath);
    await link(filePath, hardPath);
    expect(await isSameFile(filePath, filePath)).toBe(true);
    expect(await isSameFile(filePath, symPath)).toBe(true);
    expect(await isSameFile(filePath, hardPath)).toBe(true);
    expect(await isSameFile(filePath, join(dir, 'missing.pdf'))).toBe(false);

    const copiedPath = join(dir, 'copied.bin');
    const inHandle = await open(filePath, 'r');
    const outHandle = await open(copiedPath, 'w');
    try {
      const zeroCount = await copyFileRange(inHandle, outHandle, 5, 5);
      expect(zeroCount).toBe(0);
      let reported = 0;
      const copied = await copyFileRange(inHandle, outHandle, 0, 12, (n) => { reported += n; });
      expect(copied).toBe(12);
      expect(reported).toBe(12);
    } finally {
      await inHandle.close();
      await outHandle.close();
    }
    expect((await readFile(copiedPath)).equals((await readFile(filePath)).subarray(0, 12))).toBe(true);

    const fromPath = await readClassicXrefFromPath(filePath);
    const fromBuf = parseClassicXrefFromBuffer(await readFile(filePath));
    expect(fromPath.offsets).toEqual(fromBuf.offsets);
    expect(fromPath.size).toBe(fromBuf.size);
  });

  it('readObjectPrefix는 청크 경계에 걸친 stream/endobj를 더블링하고 maxBytes 초과를 거부한다', async () => {
    const dir = await createTempDir();
    // Object 1: "1 0 obj\n<< /A 1 >>\nstream\nXYZ\nendstream\nendobj\n"
    // Index of "stream" within body ("<< /A 1 >>\nstream\n...") is 11; end of "stream" is 17.
    // Header "1 0 obj\n" is 8 bytes; offset+bodyStart+streamStart+6 = 17+7 = 24 bytes.
    const obj1 = '1 0 obj\n<< /A 1 >>\nstream\nXYZ\nendstream\nendobj\n';
    const obj2 = '2 0 obj\n<< /B 2 >>\nendobj\n';
    const header = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
    const off1 = header.length;
    const off2 = off1 + obj1.length;
    const xrefStart = off2 + obj2.length;
    const pdf = `${header}${obj1}${obj2}xref\n0 3\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(off1)}${formatClassicXrefEntry(off2)}trailer\n<< /Size 3 /Root 2 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    const pdfPath = join(dir, 'prefix.pdf');
    await writeFile(pdfPath, Buffer.from(pdf, 'latin1'));

    const handle = await open(pdfPath, 'r');
    try {
      const xref = await readClassicXrefStreaming(handle);
      // Initial chunk ends RIGHT at the end of 'stream' (byte 25: "1 0 obj\n" (7) + "\n<< /A 1 >>\nstream" (18))
      const boundaryLen = obj1.indexOf('stream') + 'stream'.length;
      const streamPrefix = await readObjectPrefix(handle, xref, 1, { initialChunkBytes: boundaryLen });
      expect(streamPrefix.streamStart).toBeDefined();
      expect(streamPrefix.buf.length).toBeGreaterThan(boundaryLen);

      // Initial chunk ends RIGHT at the end of 'endobj' on object 2
      const endObjBoundary = obj2.indexOf('endobj') + 'endobj'.length;
      const endObjPrefix = await readObjectPrefix(handle, xref, 2, { initialChunkBytes: endObjBoundary });
      expect(endObjPrefix.buf.length).toBeGreaterThan(endObjBoundary);

      // maxBytes smaller than object extent without stream/endobj rejects
      await expect(
        readObjectPrefix(handle, xref, 1, { initialChunkBytes: 8, maxBytes: 12 }),
      ).rejects.toThrow('exceeded maxBytes');

      // Non-positive or non-integer chunk/max bounds throw immediately instead of looping
      await expect(
        readObjectPrefix(handle, xref, 1, { initialChunkBytes: 0 }),
      ).rejects.toThrow('initialChunkBytes must be an integer >= 1');
      await expect(
        readObjectPrefix(handle, xref, 1, { initialChunkBytes: -4 }),
      ).rejects.toThrow('initialChunkBytes must be an integer >= 1');
      await expect(
        readObjectPrefix(handle, xref, 1, { maxBytes: 0 }),
      ).rejects.toThrow('maxBytes must be an integer >= 1');
      await expect(
        readObjectPrefix(handle, xref, 1, { maxBytes: 1.5 }),
      ).rejects.toThrow('maxBytes must be an integer >= 1');

      // Permanent header failures (malformed / non-gen-0) must fail immediately without doubling
      for (const badBody of [
        Buffer.from('1 1 obj\n' + ' '.repeat(512) + '<< >>\nendobj\n', 'latin1'),
        Buffer.from('not-a-header ' + ' '.repeat(512) + 'endobj\n', 'latin1'),
      ]) {
        let reads = 0;
        const mockHandle = {
          read: async (buf: Buffer, offset: number, length: number, position: number) => {
            reads++;
            const chunk = Math.min(length, badBody.length - position);
            if (chunk <= 0) return { bytesRead: 0, buffer: buf };
            badBody.copy(buf, offset, position, position + chunk);
            return { bytesRead: chunk, buffer: buf };
          },
        } as unknown as FileHandle;
        await expect(
          readObjectPrefix(
            mockHandle,
            { offsets: new Map([[1, 0]]), sortedOffsets: [0], xrefStart: badBody.length },
            1,
            { initialChunkBytes: 64, maxBytes: 1024 },
          ),
        ).rejects.toThrow('Cannot parse object prefix for object 1');
        expect(reads).toBe(1);
      }

      // Genuinely truncated header (spaces before 'obj') still doubles and succeeds
      const longHeaderObj = Buffer.from(`1${' '.repeat(80)}0${' '.repeat(80)}obj\n<< /Ok 1 >>\nendobj\n`, 'latin1');
      let longReads = 0;
      const longMockHandle = {
        read: async (buf: Buffer, offset: number, length: number, position: number) => {
          longReads++;
          const chunk = Math.min(length, longHeaderObj.length - position);
          if (chunk <= 0) return { bytesRead: 0, buffer: buf };
          longHeaderObj.copy(buf, offset, position, position + chunk);
          return { bytesRead: chunk, buffer: buf };
        },
      } as unknown as FileHandle;
      const longPrefix = await readObjectPrefix(
        longMockHandle,
        { offsets: new Map([[1, 0]]), sortedOffsets: [0], xrefStart: longHeaderObj.length },
        1,
        { initialChunkBytes: 64, maxBytes: 1024 },
      );
      expect(longReads).toBeGreaterThan(1);
      expect(longPrefix.tokens.some((t) => t.kind === 'name' && t.text === 'Ok')).toBe(true);
    } finally {
      await handle.close();
    }
  });

  it('스왑된 objNum 헤더·중복 오프셋(다른 live objNum)·>>startxref·트레일러 문자열 내 %를 검증한다', async () => {
    // 1. Two distinct live objects pointing to the exact same byte offset must throw
    const dupOffset = Buffer.from(
      'xref\n0 3\n0000000000 65535 f \n0000000020 00000 n \n0000000020 00000 n \ntrailer\n<< /Size 3 /Root 1 0 R >>\n',
      'latin1',
    );
    expect(() => parseXrefTable(dupOffset, 0)).toThrow('Duplicate xref offset 20 referenced by distinct objects 1 and 2');

    // Reassigning obj 1 via duplicate entry releases offset 20 so obj 2 may reuse it
    const reassignedOffset = Buffer.from(
      'xref\n0 2\n0000000000 65535 f \n0000000020 00000 n \n1 2\n0000000060 00000 n \n0000000020 00000 n \ntrailer\n<< /Size 3 /Root 1 0 R >>\n',
      'latin1',
    );
    const reassigned = parseXrefTable(reassignedOffset, 0);
    expect(reassigned.get(1)).toBe(60);
    expect(reassigned.get(2)).toBe(20);

    // Freeing obj 1 releases offset 20 so obj 2 may reuse it
    const freedOffset = Buffer.from(
      'xref\n0 2\n0000000000 65535 f \n0000000020 00000 n \n1 2\n0000000000 65535 f \n0000000020 00000 n \ntrailer\n<< /Size 3 /Root 2 0 R >>\n',
      'latin1',
    );
    const freed = parseXrefTable(freedOffset, 0);
    expect(freed.has(1)).toBe(false);
    expect(freed.get(2)).toBe(20);

    // 2. Swapped object header vs xref entry fails in readObjectPrefix
    const dir = await createTempDir();
    const header = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
    const objA = '2 0 obj\n<< /Type /Catalog >>\nendobj\n'; // header says 2, xref says 1
    const objB = '1 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n'; // header says 1, xref says 2
    const offA = header.length;
    const offB = offA + objA.length;
    const xrefStart = offB + objB.length;
    const swappedPath = join(dir, 'swapped.pdf');
    await writeFile(
      swappedPath,
      Buffer.from(
        `${header}${objA}${objB}xref\n0 3\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(offA)}${formatClassicXrefEntry(offB)}trailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`,
        'latin1',
      ),
    );
    const handle = await open(swappedPath, 'r');
    try {
      const xref = await readClassicXrefStreaming(handle);
      await expect(readObjectPrefix(handle, xref, 1)).rejects.toThrow('Object header mismatch');
    } finally {
      await handle.close();
    }

    // 3. `>>startxref` with no whitespace between `>>` and `startxref` is accepted
    const noWsTail = Buffer.from('trailer << /Size 2 /Root 1 0 R >>startxref\n100\n%%EOF\n', 'latin1');
    expect(findLastStartxrefOffset(noWsTail).xrefStart).toBe(100);

    // 4. `%` inside a literal string on the same line does not mark `startxref` as a comment
    const percentInStringTail = Buffer.from('trailer << /Note (50%) >> startxref\n123\n%%EOF\n', 'latin1');
    expect(findLastStartxrefOffset(percentInStringTail).xrefStart).toBe(123);

    // 5. Unquoted `%` before `startxref` (even after a closed literal string) IS still treated as a comment
    const realCommentAfterString = Buffer.from('trailer << /Note (50%) >> % startxref\n123\n%%EOF\n', 'latin1');
    expect(() => findLastStartxrefOffset(realCommentAfterString)).toThrow('Missing startxref');

    // 6. Escaped paren before `%` inside literal string still ignores `%`
    const escapedParenStringTail = Buffer.from('trailer << /Note (50\\)%) >> startxref\n456\n%%EOF\n', 'latin1');
    expect(findLastStartxrefOffset(escapedParenStringTail).xrefStart).toBe(456);
  });
});

