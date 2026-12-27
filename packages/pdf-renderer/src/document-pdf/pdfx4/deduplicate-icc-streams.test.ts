import { existsSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { link, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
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
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib';
import { getIccProfileId } from '@publix/imaging';
import { MAX_INDIRECT_REF_DEPTH } from './pdf-stream-decode.js';
import { deduplicateIccStreams } from './deduplicate-icc-streams.js';
import { stampPdfx4 } from './stamp-pdfx4.js';
import { validatePdfx4 } from './validate-pdfx4.js';
import { buildPdfx4XmpMetadata, createPdfx4DocumentId } from './xmp-metadata.js';
import { formatClassicXrefEntry, FREE_XREF_ENTRY, readClassicXrefFromPath } from '../classic-xref-reader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_PATH = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc/JapanColor2001Coated.icc');
const ICC_BYTES = new Uint8Array(readFileSync(ICC_PATH));
const OTHER_ICC_PATH = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc/WAN-IFRAnewspaper26v5.icc');
const OTHER_ICC_BYTES = new Uint8Array(readFileSync(OTHER_ICC_PATH));

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'dedup-icc-'));
  tempDirs.push(dir);
  return dir;
};

const withRenderingIntent = (bytes: Uint8Array, intent: number): Uint8Array => {
  const copy = new Uint8Array(bytes);
  new DataView(copy.buffer).setUint32(64, intent, false);
  return copy;
};

const makeIccPdf = async (
  streams: Array<{ bytes: Uint8Array; flate?: boolean }>,
  destProfileIndex?: number,
): Promise<Uint8Array> => {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([100, 100]);
  page.drawRectangle({ x: 1, y: 1, width: 10, height: 10 });
  const refs: PDFRef[] = [];
  for (const stream of streams) {
    const created = stream.flate === true
      ? pdfDoc.context.flateStream(stream.bytes, { N: 4 })
      : pdfDoc.context.stream(stream.bytes, { N: 4 });
    refs.push(pdfDoc.context.register(created));
  }
  const colorSpaceDict = PDFDict.withContext(pdfDoc.context);
  streams.forEach((_, index) => {
    if (index === destProfileIndex) return;
    const ref = refs[index];
    if (ref === undefined) return;
    const arr = PDFArray.withContext(pdfDoc.context);
    arr.push(PDFName.of('ICCBased'));
    arr.push(ref);
    colorSpaceDict.set(PDFName.of(`CS${index}`), arr);
  });
  const resources = PDFDict.withContext(pdfDoc.context);
  resources.set(PDFName.of('ColorSpace'), colorSpaceDict);
  page.node.set(PDFName.of('Resources'), resources);

  if (destProfileIndex !== undefined) {
    const destRef = refs[destProfileIndex];
    if (destRef !== undefined) {
      const oi = PDFDict.withContext(pdfDoc.context);
      oi.set(PDFName.of('Type'), PDFName.of('OutputIntent'));
      oi.set(PDFName.of('S'), PDFName.of('GTS_PDFX'));
      oi.set(PDFName.of('OutputConditionIdentifier'), PDFHexString.fromText('JC200103'));
      oi.set(PDFName.of('DestOutputProfile'), destRef);
      const oiArray = PDFArray.withContext(pdfDoc.context);
      oiArray.push(oi);
      pdfDoc.catalog.set(PDFName.of('OutputIntents'), oiArray);
    }
  }
  return pdfDoc.save({ useObjectStreams: false });
};

const buildRawPdf = (objects: string[], rootNum: number): Buffer => {
  let text = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  objects.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(text, 'latin1'));
    text += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(text, 'latin1');
  text += `xref\n0 ${objects.length + 1}\n${FREE_XREF_ENTRY}`;
  for (const offset of offsets) text += formatClassicXrefEntry(offset);
  text += `trailer\n<< /Size ${objects.length + 1} /Root ${rootNum} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(text, 'latin1');
};

const extractIccBasedRefs = (text: string): number[] => {
  const refs: number[] = [];
  const regex = /\/ICCBased\s+(\d+)\s+0\s+R/g;
  for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
    refs.push(Number(match[1]));
  }
  return refs;
};

const getPageContentBytes = (doc: PDFDocument, pageIndex: number): Buffer => {
  const contents = doc.getPage(pageIndex).node.Contents();
  if (contents === undefined) return Buffer.alloc(0);
  if (contents instanceof PDFRawStream) return Buffer.from(contents.contents);
  if (contents instanceof PDFArray) {
    const parts: Buffer[] = [];
    for (let i = 0; i < contents.size(); i++) {
      const s = contents.lookup(i);
      if (s instanceof PDFRawStream) parts.push(Buffer.from(s.contents));
    }
    return Buffer.concat(parts);
  }
  throw new Error('unexpected contents');
};

describe('deduplicateIccStreams — 중복 ICC 스트림 제거', () => {
  it('같은 Profile ID ICCBased 2개를 병합하고 면 수·콘텐츠 바이트·xref를 유지한다', async () => {
    const dir = await tempDir();
    const icc1 = ICC_BYTES;
    const icc2 = withRenderingIntent(ICC_BYTES, 1);
    expect(getIccProfileId(icc1)).toBe(getIccProfileId(icc2));
    const inputPath = join(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    const inputBytes = await makeIccPdf([{ bytes: icc1, flate: true }, { bytes: icc2 }]);
    await writeFile(inputPath, inputBytes);

    const result = await deduplicateIccStreams({
      inputPath,
      outputPath,
      outputIntentProfileId: 'ffffffffffffffffffffffffffffffff',
    });
    expect(result.uniqueProfiles).toBe(1);
    expect(result.removedDuplicates).toBe(1);

    const outputBytes = await readFile(outputPath);
    expect(outputBytes.length).toBeLessThan(inputBytes.length);
    const refs = extractIccBasedRefs(outputBytes.toString('latin1'));
    expect(refs.length).toBe(2);
    expect(refs[0]).toBe(refs[1]);

    const inDoc = await PDFDocument.load(inputBytes);
    const outDoc = await PDFDocument.load(outputBytes);
    expect(outDoc.getPageCount()).toBe(inDoc.getPageCount());
    expect(getPageContentBytes(outDoc, 0).equals(getPageContentBytes(inDoc, 0))).toBe(true);

    const xref = await readClassicXrefFromPath(outputPath);
    for (const [objNum, offset] of xref.offsets) {
      expect(outputBytes.subarray(offset, offset + 24).toString('latin1').startsWith(`${objNum} 0 obj`)).toBe(true);
    }
  });

  it('서로 다른 Profile ID 2개는 유지한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    await writeFile(
      inputPath,
      await makeIccPdf([{ bytes: ICC_BYTES }, { bytes: OTHER_ICC_BYTES }]),
    );
    const result = await deduplicateIccStreams({
      inputPath,
      outputPath,
      outputIntentProfileId: 'ffffffffffffffffffffffffffffffff',
    });
    expect(result.uniqueProfiles).toBe(2);
    expect(result.removedDuplicates).toBe(0);
    const refs = extractIccBasedRefs((await readFile(outputPath)).toString('latin1'));
    expect(refs.length).toBe(2);
    expect(refs[0]).not.toBe(refs[1]);
  });

  it('DestOutputProfile과 같은 Profile ID(대소문자 무관)는 병합하지 않고 별도 유지한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    const profileId = getIccProfileId(ICC_BYTES).toUpperCase();
    await writeFile(
      inputPath,
      await makeIccPdf(
        [{ bytes: ICC_BYTES }, { bytes: withRenderingIntent(ICC_BYTES, 1) }, { bytes: ICC_BYTES }],
        2,
      ),
    );
    const result = await deduplicateIccStreams({ inputPath, outputPath, outputIntentProfileId: profileId });
    expect(result.uniqueProfiles).toBe(0);
    expect(result.removedDuplicates).toBe(0);
    const text = (await readFile(outputPath)).toString('latin1');
    const iccRefs = extractIccBasedRefs(text);
    const destMatch = /\/DestOutputProfile\s+(\d+)\s+0\s+R/.exec(text);
    expect(destMatch).not.toBeNull();
    const destRef = Number(destMatch?.[1]);
    expect(iccRefs.length).toBe(2);
    expect(iccRefs[0]).not.toBe(destRef);
    expect(iccRefs[1]).not.toBe(destRef);
    expect(iccRefs[0]).not.toBe(iccRefs[1]);
  });

  it('Form/중첩 dict/Indexed/Separation 내 ICCBased를 병합하고, 16KiB 초과 (stream) dict·비-ICCBased ref 보존을 검증한다', async () => {
    const dir = await tempDir();
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([100, 100]);
    const ref1 = pdfDoc.context.register(pdfDoc.context.stream(ICC_BYTES, { N: 4 }));
    const ref2 = pdfDoc.context.register(pdfDoc.context.stream(withRenderingIntent(ICC_BYTES, 1), { N: 4 }));

    const iccArr1 = pdfDoc.context.obj([PDFName.of('ICCBased'), ref1]);
    const iccArr2 = pdfDoc.context.obj([PDFName.of('ICCBased'), ref2]);
    const indexed = pdfDoc.context.obj([PDFName.of('Indexed'), iccArr2, PDFNumber.of(0), PDFHexString.of('00000000')]);
    const separation = pdfDoc.context.obj([
      PDFName.of('Separation'),
      PDFName.of('Spot'),
      iccArr2,
      pdfDoc.context.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [1, 0, 0, 0], N: 1 }),
    ]);

    const form = pdfDoc.context.stream(Buffer.from('q Q'), {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, 0, 10, 10],
      Resources: {
        ColorSpace: {
          CS1: iccArr1,
          CSIndexed: indexed,
          CSSep: separation,
        },
        BigNote: PDFHexString.fromText('x'.repeat(20_000)),
        UnrelatedRef: ref2,
      },
    });
    const formRef = pdfDoc.context.register(form);
    page.node.set(PDFName.of('Resources'), pdfDoc.context.obj({
      XObject: { Fm1: formRef },
    }));
    // Put a literal "(stream)" inside a >16KiB dict on a separate object
    const bigDict = PDFDict.withContext(pdfDoc.context);
    bigDict.set(PDFName.of('Pad'), PDFHexString.fromText(`${'(stream) '.repeat(2500)}`));
    bigDict.set(PDFName.of('CS'), pdfDoc.context.obj([PDFName.of('ICCBased'), ref2]));
    page.node.set(PDFName.of('Extra'), pdfDoc.context.register(bigDict));

    const inputPath = join(dir, 'nested.pdf');
    const outputPath = join(dir, 'nested-out.pdf');
    await writeFile(inputPath, await pdfDoc.save({ useObjectStreams: false }));

    const result = await deduplicateIccStreams({
      inputPath,
      outputPath,
      outputIntentProfileId: 'ffffffffffffffffffffffffffffffff',
    });
    expect(result.uniqueProfiles).toBe(1);
    // ref2 is still referenced by /UnrelatedRef, so it MUST NOT be freed (zero removedDuplicates).
    expect(result.removedDuplicates).toBe(0);

    const outText = (await readFile(outputPath)).toString('latin1');
    const iccRefs = extractIccBasedRefs(outText);
    expect(iccRefs.length).toBeGreaterThanOrEqual(3);
    expect(new Set(iccRefs).size).toBe(1);
    // UnrelatedRef pointing directly to old ref2 must NOT be rewritten and ref2 stays live in xref.
    expect(outText).toContain(`/UnrelatedRef ${ref2.objectNumber} 0 R`);
    const outXref = await readClassicXrefFromPath(outputPath);
    expect(outXref.offsets.has(ref2.objectNumber)).toBe(true);
  });

  it('참조가 사라진 중복 ICC 스트림은 free 처리되고 별칭 경로·비정규 배열·간접/순환 /DestOutputProfile·#XX 이름·잘린 스트림을 처리한다', async () => {
    const dir = await tempDir();
    // Unreferenced duplicate IS freed
    const dupDoc = await PDFDocument.create();
    const dupPage = dupDoc.addPage([100, 100]);
    const keepRef = dupDoc.context.register(dupDoc.context.stream(ICC_BYTES, { N: 4 }));
    const dropRef = dupDoc.context.register(dupDoc.context.stream(withRenderingIntent(ICC_BYTES, 1), { N: 4 }));
    dupPage.node.set(PDFName.of('Resources'), dupDoc.context.obj({
      ColorSpace: {
        CS1: [PDFName.of('ICCBased'), keepRef],
        CS2: [PDFName.of('ICCBased'), dropRef],
      },
    }));
    const dupIn = join(dir, 'dup-free.pdf');
    const dupOut = join(dir, 'dup-free-out.pdf');
    await writeFile(dupIn, await dupDoc.save({ useObjectStreams: false }));
    const dupRes = await deduplicateIccStreams({
      inputPath: dupIn,
      outputPath: dupOut,
      outputIntentProfileId: 'ffffffffffffffffffffffffffffffff',
    });
    expect(dupRes.removedDuplicates).toBe(1);
    const dupOutXref = await readClassicXrefFromPath(dupOut);
    expect(dupOutXref.offsets.has(dropRef.objectNumber)).toBe(false);

    // Symlink & hardlink aliasing rejected
    const symPath = join(dir, 'sym.pdf');
    await symlink(dupIn, symPath);
    await expect(
      deduplicateIccStreams({ inputPath: dupIn, outputPath: symPath, outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow('must differ');
    const hardPath = join(dir, 'hard.pdf');
    await link(dupIn, hardPath);
    await expect(
      deduplicateIccStreams({ inputPath: dupIn, outputPath: hardPath, outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow('must differ');

    // [ /ICCBased N 0 R (extra) ] must NOT be treated as a valid 4-token ICCBased array
    const extraPath = join(dir, 'extra.pdf');
    const extraOut = join(dir, 'extra-out.pdf');
    await writeFile(extraPath, buildRawPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS [ /ICCBased 4 0 R (extra) ] >> >> >>',
      '<< /N 4 /Length 1 >>\nstream\nA\nendstream',
    ], 1));
    const extraRes = await deduplicateIccStreams({
      inputPath: extraPath,
      outputPath: extraOut,
      outputIntentProfileId: '0'.repeat(32),
    });
    expect(extraRes.uniqueProfiles).toBe(0);
    expect(extraRes.removedDuplicates).toBe(0);

    // Indirect /DestOutputProfile chain protects terminal profile from merging
    const iccBuf = Buffer.from(ICC_BYTES);
    const makeStreamObj = (num: number, data: Buffer): Buffer => Buffer.concat([
      Buffer.from(`${num} 0 obj\n<< /N 4 /Length ${data.length} >>\nstream\n`, 'latin1'),
      data,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
    const header = Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1');
    const chainObjs = [
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R /OutputIntents [ << /Type /OutputIntent /S /GTS_PDFX /Dest#4FutputProfile 5 0 R >> ] >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS1 [ /ICC#42ased 4 0 R ] /CS2 [ /ICCBased 6 0 R ] >> >> >>\nendobj\n', 'latin1'),
      makeStreamObj(4, iccBuf),
      Buffer.from('5 0 obj\n4 0 R\nendobj\n', 'latin1'),
      makeStreamObj(6, Buffer.from(withRenderingIntent(ICC_BYTES, 1))),
    ];
    let chainPos = header.length;
    const chainOffsets: number[] = [];
    for (const part of chainObjs) {
      chainOffsets.push(chainPos);
      chainPos += part.length;
    }
    const chainXref = `xref\n0 ${chainObjs.length + 1}\n${FREE_XREF_ENTRY}${chainOffsets.map((o) => formatClassicXrefEntry(o)).join('')}trailer\n<< /Size ${chainObjs.length + 1} /Root 1 0 R >>\nstartxref\n${chainPos}\n%%EOF\n`;
    const chainIn = join(dir, 'chain.pdf');
    const chainOut = join(dir, 'chain-out.pdf');
    await writeFile(chainIn, Buffer.concat([header, ...chainObjs, Buffer.from(chainXref, 'latin1')]));
    const chainRes = await deduplicateIccStreams({
      inputPath: chainIn,
      outputPath: chainOut,
      outputIntentProfileId: '0'.repeat(32),
    });
    // obj 4 is protected via /Dest#4FutputProfile -> 5 0 R -> 4 0 R; obj 6 becomes canonical alone
    expect(chainRes.uniqueProfiles).toBe(1);
    expect(chainRes.removedDuplicates).toBe(0);
    const chainOutText = (await readFile(chainOut)).toString('latin1');
    expect(chainOutText).toContain('/CS1 [ /ICC#42ased 4 0 R ]');
    expect(chainOutText).toContain('/CS2 [ /ICCBased 6 0 R ]');

    // Indirect [ /ICCBased 5 0 R ] -> 6 0 R chain resolves to stream 6 cleanly
    const iccIndirectObjs = [
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS1 [ /ICCBased 5 0 R ] /CS2 [ /ICCBased 4 0 R ] >> >> >>\nendobj\n', 'latin1'),
      makeStreamObj(4, iccBuf),
      Buffer.from('5 0 obj\n6 0 R\nendobj\n', 'latin1'),
      makeStreamObj(6, Buffer.from(withRenderingIntent(ICC_BYTES, 1))),
    ];
    let iccIndPos = header.length;
    const iccIndOffsets: number[] = [];
    for (const part of iccIndirectObjs) {
      iccIndOffsets.push(iccIndPos);
      iccIndPos += part.length;
    }
    const iccIndXref = `xref\n0 ${iccIndirectObjs.length + 1}\n${FREE_XREF_ENTRY}${iccIndOffsets.map((o) => formatClassicXrefEntry(o)).join('')}trailer\n<< /Size ${iccIndirectObjs.length + 1} /Root 1 0 R >>\nstartxref\n${iccIndPos}\n%%EOF\n`;
    const iccIndIn = join(dir, 'icc-indirect.pdf');
    const iccIndOut = join(dir, 'icc-indirect-out.pdf');
    await writeFile(iccIndIn, Buffer.concat([header, ...iccIndirectObjs, Buffer.from(iccIndXref, 'latin1')]));
    const iccIndRes = await deduplicateIccStreams({
      inputPath: iccIndIn,
      outputPath: iccIndOut,
      outputIntentProfileId: '0'.repeat(32),
    });
    expect(iccIndRes.uniqueProfiles).toBe(1);
    expect(iccIndRes.removedDuplicates).toBe(2);
    const iccIndOutXref = await readClassicXrefFromPath(iccIndOut);
    expect(iccIndOutXref.offsets.has(5)).toBe(false);
    expect(iccIndOutXref.offsets.has(6)).toBe(false);

    // Non-cyclic deep /DestOutputProfile chain exceeding MAX_INDIRECT_REF_DEPTH is rejected
    const deepCount = MAX_INDIRECT_REF_DEPTH + 3;
    const deepObjects = [
      '<< /Type /Catalog /Pages 2 0 R /OutputIntents [ << /DestOutputProfile 3 0 R >> ] >>',
      '<< /Type /Pages /Kids [] /Count 0 >>',
      ...Array.from({ length: deepCount }, (_, i) => (i + 1 < deepCount ? `${4 + i} 0 R` : '<< >>')),
    ];
    const deepIn = join(dir, 'deep-chain.pdf');
    await writeFile(deepIn, buildRawPdf(deepObjects, 1));
    await expect(
      deduplicateIccStreams({ inputPath: deepIn, outputPath: join(dir, 'deep-chain-out.pdf'), outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow('exceeded limit');

    // Non-cyclic deep /Filter chain exceeding MAX_INDIRECT_REF_DEPTH cannot bypass resolveNodeDeep cap
    const deepFilterChainLen = MAX_INDIRECT_REF_DEPTH + 4;
    const deepFilterParts: Buffer[] = [
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS [ /ICCBased 4 0 R ] >> >> >>\nendobj\n', 'latin1'),
      Buffer.concat([
        Buffer.from(`4 0 obj\n<< /N 4 /Filter 5 0 R /Length ${iccBuf.length} >>\nstream\n`, 'latin1'),
        iccBuf,
        Buffer.from('\nendstream\nendobj\n', 'latin1'),
      ]),
    ];
    for (let i = 0; i < deepFilterChainLen; i++) {
      const objNum = 5 + i;
      const body = i + 1 < deepFilterChainLen ? `${objNum + 1} 0 R` : '/FlateDecode';
      deepFilterParts.push(Buffer.from(`${objNum} 0 obj\n${body}\nendobj\n`, 'latin1'));
    }
    let dfPos = header.length;
    const dfOffsets: number[] = [];
    for (const part of deepFilterParts) {
      dfOffsets.push(dfPos);
      dfPos += part.length;
    }
    const dfXref = `xref\n0 ${deepFilterParts.length + 1}\n${FREE_XREF_ENTRY}${dfOffsets.map((o) => formatClassicXrefEntry(o)).join('')}trailer\n<< /Size ${deepFilterParts.length + 1} /Root 1 0 R >>\nstartxref\n${dfPos}\n%%EOF\n`;
    const deepFilterIn = join(dir, 'deep-filter.pdf');
    await writeFile(deepFilterIn, Buffer.concat([header, ...deepFilterParts, Buffer.from(dfXref, 'latin1')]));
    await expect(
      deduplicateIccStreams({ inputPath: deepFilterIn, outputPath: join(dir, 'deep-filter-out.pdf'), outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow('exceeded limit');

    // Cyclic /DestOutputProfile chain is rejected
    const cyclicIn = join(dir, 'cyclic.pdf');
    await writeFile(cyclicIn, buildRawPdf([
      '<< /Type /Catalog /Pages 2 0 R /OutputIntents [ << /DestOutputProfile 3 0 R >> ] >>',
      '<< /Type /Pages /Kids [] /Count 0 >>',
      '4 0 R',
      '3 0 R',
    ], 1));
    await expect(
      deduplicateIccStreams({ inputPath: cyclicIn, outputPath: join(dir, 'cyclic-out.pdf'), outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow('cyclic /DestOutputProfile');

    // Truncated ICC stream is rejected
    const truncIn = join(dir, 'trunc.pdf');
    await writeFile(truncIn, buildRawPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS [ /ICCBased 4 0 R ] >> >> >>',
      '<< /N 4 /Length 500 >>\nstream\nABC\nendstream',
    ], 1));
    await expect(
      deduplicateIccStreams({ inputPath: truncIn, outputPath: join(dir, 'trunc-out.pdf'), outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow('truncated');
  });

  it('간접 /Length·/Filter·/DecodeParms를 해석하고 빈 PDF는 거부한다', async () => {
    const dir = await tempDir();
    const compressed = deflateSync(Buffer.from(ICC_BYTES));

    const prefix1 = Buffer.from(
      `<< /N 4 /Length 5 0 R /Filter 6 0 R /DecodeParms 7 0 R >>\nstream\n`,
      'latin1',
    );
    const prefix2 = Buffer.from(`<< /N 4 /Length ${ICC_BYTES.byteLength} >>\nstream\n`, 'latin1');
    const suffix = Buffer.from('\nendstream', 'latin1');

    const objParts: Buffer[] = [
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS1 [ /ICCBased 4 0 R ] /CS2 [ /ICCBased 8 0 R ] >> >> >>\nendobj\n', 'latin1'),
      Buffer.concat([Buffer.from('4 0 obj\n', 'latin1'), prefix1, compressed, suffix, Buffer.from('\nendobj\n', 'latin1')]),
      Buffer.from(`5 0 obj\n${compressed.length}\nendobj\n`, 'latin1'),
      Buffer.from('6 0 obj\n/FlateDecode\nendobj\n', 'latin1'),
      Buffer.from('7 0 obj\n<< /Predictor 1 >>\nendobj\n', 'latin1'),
      Buffer.concat([Buffer.from('8 0 obj\n', 'latin1'), prefix2, Buffer.from(withRenderingIntent(ICC_BYTES, 1)), suffix, Buffer.from('\nendobj\n', 'latin1')]),
    ];
    const header = Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1');
    const offsets: number[] = [];
    let pos = header.length;
    for (const part of objParts) {
      offsets.push(pos);
      pos += part.length;
    }
    const xrefStart = pos;
    let xrefText = `xref\n0 ${objParts.length + 1}\n${FREE_XREF_ENTRY}`;
    for (const off of offsets) xrefText += formatClassicXrefEntry(off);
    xrefText += `trailer\n<< /Size ${objParts.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    const indirectPath = join(dir, 'indirect.pdf');
    const indirectOut = join(dir, 'indirect-out.pdf');
    await writeFile(indirectPath, Buffer.concat([header, ...objParts, Buffer.from(xrefText, 'latin1')]));

    const indirectRes = await deduplicateIccStreams({
      inputPath: indirectPath,
      outputPath: indirectOut,
      outputIntentProfileId: 'ffffffffffffffffffffffffffffffff',
    });
    expect(indirectRes.uniqueProfiles).toBe(1);
    expect(indirectRes.removedDuplicates).toBe(1);

    // Empty PDF (no objects) must throw
    const emptyPath = join(dir, 'empty.pdf');
    await writeFile(emptyPath, buildRawPdf([], 1));
    await expect(
      deduplicateIccStreams({
        inputPath: emptyPath,
        outputPath: join(dir, 'empty-out.pdf'),
        outputIntentProfileId: 'ffffffffffffffffffffffffffffffff',
      }),
    ).rejects.toThrow('no objects');
  });

  it('같은 Profile ID라도 /N·/Alternate·/Range가 다르면 병합하지 않고, 손상 ICC·endstream 오류·DestOutputProfile 직접 참조·uniqueProfiles 제외를 검증한다', async () => {
    const dir = await tempDir();
    const iccBuf = Buffer.from(ICC_BYTES);
    const makePdf = (objects: Buffer[], rootNum = 1): Buffer => {
      const header = Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1');
      const offsets: number[] = [];
      let pos = header.length;
      for (const part of objects) {
        offsets.push(pos);
        pos += part.length;
      }
      const xref = `xref\n0 ${objects.length + 1}\n${FREE_XREF_ENTRY}${offsets.map((o) => formatClassicXrefEntry(o)).join('')}trailer\n<< /Size ${objects.length + 1} /Root ${rootNum} 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
      return Buffer.concat([header, ...objects, Buffer.from(xref, 'latin1')]);
    };
    const makeStream = (num: number, extraDict: string, data: Buffer, endSuffix = '\nendstream\nendobj\n'): Buffer => Buffer.concat([
      Buffer.from(`${num} 0 obj\n<< ${extraDict} /Length ${data.length} >>\nstream\n`, 'latin1'),
      data,
      Buffer.from(endSuffix, 'latin1'),
    ]);

    // Same Profile ID with different /N, /Alternate, /Range must NOT merge
    const diffDictIn = join(dir, 'diff-dict.pdf');
    const diffDictOut = join(dir, 'diff-dict-out.pdf');
    await writeFile(diffDictIn, makePdf([
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /C1 [ /ICCBased 4 0 R ] /C2 [ /ICCBased 5 0 R ] /C3 [ /ICCBased 6 0 R ] /C4 [ /ICCBased 7 0 R ] >> >> >>\nendobj\n', 'latin1'),
      makeStream(4, '/N 4', iccBuf),
      makeStream(5, '/N 3', iccBuf),
      makeStream(6, '/N 4 /Alternate /DeviceCMYK', iccBuf),
      makeStream(7, '/N 4 /Range [0 1 0 1 0 1 0 1]', iccBuf),
    ]));
    const diffRes = await deduplicateIccStreams({
      inputPath: diffDictIn,
      outputPath: diffDictOut,
      outputIntentProfileId: '0'.repeat(32),
    });
    expect(diffRes.uniqueProfiles).toBe(1);
    expect(diffRes.removedDuplicates).toBe(0);

    // Corrupt ICC bytes rejected
    const corruptIccIn = join(dir, 'corrupt-icc.pdf');
    await writeFile(corruptIccIn, makePdf([
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /C1 [ /ICCBased 4 0 R ] >> >> >>\nendobj\n', 'latin1'),
      makeStream(4, '/N 4', Buffer.from('not-an-icc-profile')),
    ]));
    await expect(
      deduplicateIccStreams({ inputPath: corruptIccIn, outputPath: join(dir, 'corrupt-icc-out.pdf'), outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow();

    // Missing/corrupt endstream boundary rejected
    const badEndIn = join(dir, 'bad-end.pdf');
    await writeFile(badEndIn, makePdf([
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /C1 [ /ICCBased 4 0 R ] >> >> >>\nendobj\n', 'latin1'),
      makeStream(4, '/N 4', iccBuf, '\nendstreamGARBAGE\nendobj\n'),
    ]));
    await expect(
      deduplicateIccStreams({ inputPath: badEndIn, outputPath: join(dir, 'bad-end-out.pdf'), outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow('endstream');

    // ICCBased pointing directly to DestOutputProfile is excluded from uniqueProfiles and never merged
    const directDestIn = join(dir, 'direct-dest.pdf');
    const directDestOut = join(dir, 'direct-dest-out.pdf');
    await writeFile(directDestIn, makePdf([
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R /OutputIntents [ << /Type /OutputIntent /S /GTS_PDFX /DestOutputProfile 4 0 R >> ] >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /C1 [ /ICCBased 4 0 R ] /C2 [ /ICCBased 5 0 R ] >> >> >>\nendobj\n', 'latin1'),
      makeStream(4, '/N 4', iccBuf),
      makeStream(5, '/N 4', Buffer.from(OTHER_ICC_BYTES)),
    ]));
    const directRes = await deduplicateIccStreams({
      inputPath: directDestIn,
      outputPath: directDestOut,
      outputIntentProfileId: '0'.repeat(32),
    });
    expect(directRes.uniqueProfiles).toBe(1);
    expect(directRes.removedDuplicates).toBe(0);

    // M-2: Indirect /Filter or /DecodeParms pointing to a stream is rejected
    const streamFilterIn = join(dir, 'stream-filter.pdf');
    await writeFile(streamFilterIn, makePdf([
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /C1 [ /ICCBased 4 0 R ] >> >> >>\nendobj\n', 'latin1'),
      makeStream(4, '/N 4 /Filter 5 0 R', iccBuf),
      makeStream(5, '', Buffer.from('hi')),
    ]));
    await expect(
      deduplicateIccStreams({ inputPath: streamFilterIn, outputPath: join(dir, 'stream-filter-out.pdf'), outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow('stream node 5 0 R');

    const streamParmsIn = join(dir, 'stream-parms.pdf');
    await writeFile(streamParmsIn, makePdf([
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /C1 [ /ICCBased 4 0 R ] >> >> >>\nendobj\n', 'latin1'),
      makeStream(4, '/N 4 /Filter /FlateDecode /DecodeParms 5 0 R', Buffer.from(deflateSync(iccBuf))),
      makeStream(5, '', Buffer.from('hi')),
    ]));
    await expect(
      deduplicateIccStreams({ inputPath: streamParmsIn, outputPath: join(dir, 'stream-parms-out.pdf'), outputIntentProfileId: '0'.repeat(32) }),
    ).rejects.toThrow('stream node 5 0 R');

    // Chain integration: stampPdfx4 -> deduplicateIccStreams -> validatePdfx4 passes cleanly
    const chainDoc = await PDFDocument.create();
    const chainPage = chainDoc.addPage([200, 100]);
    chainPage.setTrimBox(0, 0, 200, 100);
    const otherRef1 = chainDoc.context.register(PDFRawStream.of(chainDoc.context.obj({ N: 4 }), OTHER_ICC_BYTES));
    const otherRef2 = chainDoc.context.register(PDFRawStream.of(chainDoc.context.obj({ N: 4 }), withRenderingIntent(OTHER_ICC_BYTES, 1)));
    const csDict = PDFDict.withContext(chainDoc.context);
    csDict.set(PDFName.of('CS1'), chainDoc.context.obj([PDFName.of('ICCBased'), otherRef1]));
    csDict.set(PDFName.of('CS2'), chainDoc.context.obj([PDFName.of('ICCBased'), otherRef2]));
    const resDict = PDFDict.withContext(chainDoc.context);
    resDict.set(PDFName.of('ColorSpace'), csDict);
    chainPage.node.set(PDFName.of('Resources'), resDict);
    const chainRawPath = join(dir, 'chain-raw.pdf');
    const chainStampedPath = join(dir, 'chain-stamped.pdf');
    const chainDedupPath = join(dir, 'chain-dedup.pdf');
    await writeFile(chainRawPath, await chainDoc.save({ useObjectStreams: false }));
    const stampedAt = new Date('2026-12-24T03:04:05Z');
    await stampPdfx4({
      inputPath: chainRawPath,
      outputPath: chainStampedPath,
      xmpMetadata: buildPdfx4XmpMetadata({
        title: 'chain-test',
        producer: 'publix-test',
        creatorTool: 'publix-test',
        documentId: createPdfx4DocumentId('chain-test@1'),
        createdAt: stampedAt,
      }),
      outputIntent: {
        outputConditionIdentifier: 'JC200103',
        outputCondition: 'Japan Color 2001 Coated',
        registryName: 'http://www.color.org',
        iccProfile: ICC_BYTES,
      },
      producer: 'publix-test',
      stampedAt,
    });
    const chainDedupRes = await deduplicateIccStreams({
      inputPath: chainStampedPath,
      outputPath: chainDedupPath,
      outputIntentProfileId: getIccProfileId(ICC_BYTES),
    });
    expect(chainDedupRes).toEqual({ uniqueProfiles: 1, removedDuplicates: 1 });
    const chainReport = await validatePdfx4(chainDedupPath);
    expect(chainReport.violations).toEqual([]);
    expect(chainReport.passed).toBe(true);

    // Mid-write failure preserves pre-existing outputPath and cleans up temp file
    const midFailOut = join(dir, 'mid-fail.pdf');
    await writeFile(midFailOut, 'SENTINEL_BYTES');
    fsWriteFault.failAfterWrites = 1;
    try {
      await expect(
        deduplicateIccStreams({
          inputPath: directDestIn,
          outputPath: midFailOut,
          outputIntentProfileId: '0'.repeat(32),
        }),
      ).rejects.toThrow('Simulated mid-write disk error');
    } finally {
      fsWriteFault.failAfterWrites = null;
    }
    expect((await readFile(midFailOut)).toString('latin1')).toBe('SENTINEL_BYTES');

    // Non-existent target leaves no partial file behind
    const midFailNew = join(dir, 'mid-fail-new.pdf');
    fsWriteFault.failAfterWrites = 1;
    try {
      await expect(
        deduplicateIccStreams({
          inputPath: directDestIn,
          outputPath: midFailNew,
          outputIntentProfileId: '0'.repeat(32),
        }),
      ).rejects.toThrow('Simulated mid-write disk error');
    } finally {
      fsWriteFault.failAfterWrites = null;
    }
    expect(existsSync(midFailNew)).toBe(false);
  });

  it('유효하지 않은 outputIntentProfileId·후행 공백 없는 유지 객체·alias < target 간접 /ICCBased 체인을 검증한다', async () => {
    const dir = await tempDir();
    const iccBuf = Buffer.from(ICC_BYTES);
    const header = Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1');
    const makeStreamObj = (num: number, data: Buffer): Buffer => Buffer.concat([
      Buffer.from(`${num} 0 obj\n<< /N 4 /Length ${data.length} >>\nstream\n`, 'latin1'),
      data,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);

    // 1. Invalid outputIntentProfileId is rejected
    const dummyIn = join(dir, 'dummy.pdf');
    await writeFile(dummyIn, buildRawPdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>'], 1));
    await expect(
      deduplicateIccStreams({ inputPath: dummyIn, outputPath: join(dir, 'dummy-out.pdf'), outputIntentProfileId: 'not-a-hex-id' }),
    ).rejects.toThrow('32-character hex string');
    await expect(
      deduplicateIccStreams({ inputPath: dummyIn, outputPath: join(dir, 'dummy-out.pdf'), outputIntentProfileId: '' }),
    ).rejects.toThrow('32-character hex string');

    // 2. Indirect /ICCBased alias where alias (4) < target stream (5), plus duplicate stream (6),
    //    AND kept object 3 has NO trailing whitespace before removed object 4.
    const aliasLessObjs = [
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS1 [ /ICCBased 4 0 R ] /CS2 [ /ICCBased 6 0 R ] >> >> >>\nendobj', 'latin1'), // NO trailing newline!
      Buffer.from('4 0 obj\n5 0 R\nendobj\n', 'latin1'),
      makeStreamObj(5, iccBuf),
      makeStreamObj(6, Buffer.from(withRenderingIntent(ICC_BYTES, 1))),
    ];
    let pos = header.length;
    const offsets: number[] = [];
    for (const part of aliasLessObjs) {
      offsets.push(pos);
      pos += part.length;
    }
    const xrefText = `xref\n0 ${aliasLessObjs.length + 1}\n${FREE_XREF_ENTRY}${offsets.map(formatClassicXrefEntry).join('')}trailer\n<< /Size ${aliasLessObjs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
    const aliasIn = join(dir, 'alias-less.pdf');
    const aliasOut = join(dir, 'alias-less-out.pdf');
    await writeFile(aliasIn, Buffer.concat([header, ...aliasLessObjs, Buffer.from(xrefText, 'latin1')]));

    const res = await deduplicateIccStreams({
      inputPath: aliasIn,
      outputPath: aliasOut,
      outputIntentProfileId: '0'.repeat(32),
    });
    expect(res.uniqueProfiles).toBe(1);
    expect(res.removedDuplicates).toBe(2);

    const outBytes = await readFile(aliasOut);
    const outText = outBytes.toString('latin1');
    // Both references point directly to canonical terminal stream 5 (no extra hop through alias 4)
    expect(outText).toContain('/CS1 [ /ICCBased 5 0 R ]');
    expect(outText).toContain('/CS2 [ /ICCBased 5 0 R ]');
    // No merged token like `endobj5 0 obj`
    expect(outText).not.toMatch(/endobj\d+ 0 obj/);
    expect(outText).toMatch(/endobj\n5 0 obj/);

    const outXref = await readClassicXrefFromPath(aliasOut);
    expect(outXref.offsets.has(4)).toBe(false);
    expect(outXref.offsets.has(5)).toBe(true);
    expect(outXref.offsets.has(6)).toBe(false);
    expect((await PDFDocument.load(outBytes)).getPageCount()).toBe(1);

    // 3. Name containing comma does not collide in semantic key serialization
    const commaIn = join(dir, 'comma.pdf');
    const commaOut = join(dir, 'comma-out.pdf');
    const commaObjs = [
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS1 [ /ICCBased 4 0 R ] /CS2 [ /ICCBased 5 0 R ] >> >> >>\nendobj\n', 'latin1'),
      Buffer.concat([Buffer.from(`4 0 obj\n<< /N 4 /Alternate [ /A#2CB /C ] /Length ${iccBuf.length} >>\nstream\n`, 'latin1'), iccBuf, Buffer.from('\nendstream\nendobj\n', 'latin1')]),
      Buffer.concat([Buffer.from(`5 0 obj\n<< /N 4 /Alternate [ /A /B#2CC ] /Length ${iccBuf.length} >>\nstream\n`, 'latin1'), iccBuf, Buffer.from('\nendstream\nendobj\n', 'latin1')]),
    ];
    let cPos = header.length;
    const cOffsets: number[] = [];
    for (const part of commaObjs) {
      cOffsets.push(cPos);
      cPos += part.length;
    }
    const cXref = `xref\n0 ${commaObjs.length + 1}\n${FREE_XREF_ENTRY}${cOffsets.map(formatClassicXrefEntry).join('')}trailer\n<< /Size ${commaObjs.length + 1} /Root 1 0 R >>\nstartxref\n${cPos}\n%%EOF\n`;
    await writeFile(commaIn, Buffer.concat([header, ...commaObjs, Buffer.from(cXref, 'latin1')]));
    const commaRes = await deduplicateIccStreams({
      inputPath: commaIn,
      outputPath: commaOut,
      outputIntentProfileId: '0'.repeat(32),
    });
    expect(commaRes.removedDuplicates).toBe(0);

    // 4. Non-colorspace context (/Custom and /DeviceN ink-names array) must not be rewritten
    const nonCsIn = join(dir, 'non-cs-context-in.pdf');
    const nonCsOut = join(dir, 'non-cs-context-out.pdf');
    const nonCsObjs = [
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Custom [ /ICCBased 4 0 R ] /ColorSpace << /DN [ /DeviceN [ [ /ICCBased 5 0 R ] ] /DeviceCMYK << /FunctionType 2 >> ] /DNDirect [ /DeviceN [ /ICCBased 5 0 R ] /DeviceCMYK << /FunctionType 2 >> ] >> >> >>\nendobj\n', 'latin1'),
      Buffer.concat([Buffer.from(`4 0 obj\n<< /N 4 /Length ${iccBuf.length} >>\nstream\n`, 'latin1'), iccBuf, Buffer.from('\nendstream\nendobj\n', 'latin1')]),
      Buffer.concat([Buffer.from(`5 0 obj\n<< /N 4 /Length ${iccBuf.length} >>\nstream\n`, 'latin1'), iccBuf, Buffer.from('\nendstream\nendobj\n', 'latin1')]),
    ];
    let nPos = header.length;
    const nOffsets: number[] = [];
    for (const part of nonCsObjs) {
      nOffsets.push(nPos);
      nPos += part.length;
    }
    const nXref = `xref\n0 ${nonCsObjs.length + 1}\n${FREE_XREF_ENTRY}${nOffsets.map(formatClassicXrefEntry).join('')}trailer\n<< /Size ${nonCsObjs.length + 1} /Root 1 0 R >>\nstartxref\n${nPos}\n%%EOF\n`;
    await writeFile(nonCsIn, Buffer.concat([header, ...nonCsObjs, Buffer.from(nXref, 'latin1')]));
    const nonCsRes = await deduplicateIccStreams({
      inputPath: nonCsIn,
      outputPath: nonCsOut,
      outputIntentProfileId: '0'.repeat(32),
    });
    expect(nonCsRes.uniqueProfiles).toBe(0);
    expect(nonCsRes.removedDuplicates).toBe(0);
    const nonCsOutText = (await readFile(nonCsOut)).toString('latin1');
    expect(nonCsOutText).toContain('/Custom [ /ICCBased 4 0 R ]');
    expect(nonCsOutText).toContain('/DN [ /DeviceN [ [ /ICCBased 5 0 R ] ]');
    expect(nonCsOutText).toContain('/DNDirect [ /DeviceN [ /ICCBased 5 0 R ]');
  });
});


describe('PX4-F7: Trailer /ID token-based rewrite', () => {
  const buildDedupPdf = (trailerBody: string): Buffer => {
    const header = Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1');
    const makeStreamObj = (num: number, data: Buffer): Buffer => Buffer.concat([
      Buffer.from(`${num} 0 obj\n<< /N 4 /Length ${data.length} >>\nstream\n`, 'latin1'),
      data,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
    const parts: Buffer[] = [
      Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
      Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
      Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ColorSpace << /CS1 [ /ICCBased 4 0 R ] /CS2 [ /ICCBased 5 0 R ] >> >> >>\nendobj\n', 'latin1'),
      makeStreamObj(4, Buffer.from(ICC_BYTES)),
      makeStreamObj(5, Buffer.from(withRenderingIntent(ICC_BYTES, 1))),
    ];
    const offsets: number[] = [];
    let pos = header.length;
    for (const part of parts) {
      offsets.push(pos);
      pos += part.length;
    }
    const xref = `xref\n0 ${parts.length + 1}\n${FREE_XREF_ENTRY}${offsets.map(formatClassicXrefEntry).join('')}trailer\n${trailerBody}\nstartxref\n${pos}\n%%EOF\n`;
    return Buffer.concat([header, ...parts, Buffer.from(xref, 'latin1')]);
  };

  it('rewrites hex /ID preserving id1 case-normalized and leaving other strings containing /ID untouched', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'hex-id.pdf');
    const outputPath = join(dir, 'hex-id-out.pdf');
    const trailerBody = '<< /Size 6 /Root 1 0 R /ID [<00112233445566778899aabbccddeeff> <ffeeddccbbaa99887766554433221100>] /Ghost (prefix /ID [<00112233445566778899aabbccddeeff> <ffeeddccbbaa99887766554433221100>] suffix) >>';
    await writeFile(inputPath, buildDedupPdf(trailerBody));
    const result = await deduplicateIccStreams({
      inputPath,
      outputPath,
      outputIntentProfileId: 'ffffffffffffffffffffffffffffffff',
    });
    expect(result.removedDuplicates).toBe(1);
    const text = (await readFile(outputPath)).toString('latin1');
    const trailer = text.slice(text.lastIndexOf('trailer\n'));
    expect(trailer).toMatch(/\/ID \[<00112233445566778899AABBCCDDEEFF> <[0-9A-F]{32}>\]/);
    expect(trailer).toContain('/Ghost (prefix /ID [<00112233445566778899aabbccddeeff> <ffeeddccbbaa99887766554433221100>] suffix)');
  });

  it('decodes literal /ID string escapes/octal/nested parens, preserves id1 raw bytes as uppercase hex, and updates id2', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'literal-id.pdf');
    const outputPath = join(dir, 'literal-id-out.pdf');
    const literalId1 = String.raw`(\000\001\(\)\\\377\253\315\n\r"\177\200\220\240A)`;
    const trailerBody = `<< /Size 6 /Root 1 0 R /ID [${literalId1} (second-id-second)] >>`;
    await writeFile(inputPath, buildDedupPdf(trailerBody));
    const result = await deduplicateIccStreams({
      inputPath,
      outputPath,
      outputIntentProfileId: 'ffffffffffffffffffffffffffffffff',
    });
    expect(result.removedDuplicates).toBe(1);
    const text = (await readFile(outputPath)).toString('latin1');
    const trailer = text.slice(text.lastIndexOf('trailer\n'));
    expect(trailer).toMatch(/\/ID \[<000128295CFFABCD0A0D227F8090A041> <[0-9A-F]{32}>\]/);
  });
});
