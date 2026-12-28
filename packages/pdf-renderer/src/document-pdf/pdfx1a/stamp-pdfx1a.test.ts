import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { link, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { assertValidPdfx1aOutputIntent, stampPdfx1a, type StampPdfx1aOptions } from './stamp-pdfx1a.js';
import { formatPdfDateUtc } from '../pdfx/stamp-helpers.js';
import { GTS_PDFX_CONFORMANCE_PDFX1A } from './types.js';
import { ICC_REGISTRY_URL, type Pdfx4OutputIntent } from '../pdfx4/types.js';
import {
  formatClassicXrefEntry,
  FREE_XREF_ENTRY,
  readClassicXrefFromPath,
} from '../classic-xref-reader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_PATH = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc/JapanColor2001Coated.icc');
const ICC_BYTES = new Uint8Array(readFileSync(ICC_PATH));

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'stamp-pdfx1a-'));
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
  overrides: Partial<StampPdfx1aOptions> = {},
): StampPdfx1aOptions => ({
  inputPath,
  outputPath,
  outputIntent: OUTPUT_INTENT,
  documentTitle: 'title',
  producer: 'publix',
  creator: 'publix-test',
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

describe('stampPdfx1a — PDF/X-1a:2001 스탬프', () => {
  it('스탬프 뒤 pdf-lib 로드·면 수·콘텐츠 스트림이 유지되고 헤더 1.3·Info 8키·카탈로그에 /Metadata가 없다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    const inputDoc = await PDFDocument.load(await readFile(inputPath));
    await stampPdfx1a(buildOptions(inputPath, outputPath));

    const outputText = (await readFile(outputPath)).toString('latin1');
    expect(outputText.startsWith('%PDF-1.3\n')).toBe(true);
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
    expect(new Set(catalogKeys)).toEqual(new Set(['/Type', '/Pages', '/OutputIntents']));
    expect(outputDoc.catalog.lookup(PDFName.of('Metadata'))).toBeUndefined();
    expect(outputDoc.catalog.lookup(PDFName.of('Pages'))).toBeDefined();

    // Info has exactly the 8 required keys with the X-1a identification values.
    const infoNumMatch = /trailer[\s\S]*?\/Info (\d+) 0 R/.exec(outputText);
    expect(infoNumMatch).not.toBeNull();
    const infoObjMatch = new RegExp(`${infoNumMatch?.[1]} 0 obj\\n<<\\n([\\s\\S]*?)\\n>>\\nendobj`).exec(outputText);
    expect(infoObjMatch).not.toBeNull();
    const infoKeys = [...(infoObjMatch?.[1] ?? '').matchAll(/^\/([A-Za-z0-9_]+)(?: |$)/gm)]
      .map((m) => `/${m[1]}`);
    expect(new Set(infoKeys)).toEqual(new Set([
      '/Title',
      '/Creator',
      '/Producer',
      '/CreationDate',
      '/ModDate',
      '/Trapped',
      '/GTS_PDFXVersion',
      '/GTS_PDFXConformance',
    ]));
    expect(outputText).toContain('/GTS_PDFXVersion (PDF/X-1:2001)');
    expect(outputText).toContain(`/GTS_PDFXConformance (${GTS_PDFX_CONFORMANCE_PDFX1A})`);
    expect(outputText).toContain('/Title (title)');
    expect(outputText).toContain('/Creator (publix-test)');
    expect(outputText).toContain('/Trapped /False');
  });

  it('version: 2003은 %PDF-1.4, /GTS_PDFXVersion (PDF/X-1a:2003) 단독, OutputIntent /Info를 기록한다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in2003.pdf');
    const outputPath = join(dir, 'out2003.pdf');
    await stampPdfx1a(buildOptions(inputPath, outputPath, {
      version: '2003',
      outputIntent: {
        ...OUTPUT_INTENT,
        info: 'FOGRA39 coated offset',
      },
    }));
    const text = (await readFile(outputPath)).toString('latin1');
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('/GTS_PDFXVersion (PDF/X-1a:2003)');
    expect(text).not.toContain('/GTS_PDFXConformance');
    expect(text).toContain('/Info (FOGRA39 coated offset)');
  });

  it('트레일러 /ID가 GTS_PDFX_CONFORMANCE_PDFX1A를 시드로 한 MD5 값 두 개이고 기존 Info를 free로 표시한다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    const inputXref = await readClassicXrefFromPath(inputPath);
    await stampPdfx1a(buildOptions(inputPath, outputPath));
    const bytes = await readFile(outputPath);
    const text = bytes.toString('latin1');

    const pdfDate = formatPdfDateUtc(STAMPED_AT);
    const expectedId = createHash('md5')
      .update(`${pdfDate}|${resolve(outputPath)}|${bytes.length}|publix|${GTS_PDFX_CONFORMANCE_PDFX1A}`)
      .digest('hex');
    const idMatch = /\/ID \[<([0-9a-f]{32})> <([0-9a-f]{32})>\]/.exec(text);
    expect(idMatch).not.toBeNull();
    expect(idMatch?.[1]).toBe(expectedId);
    expect(idMatch?.[2]).toBe(expectedId);
    expect(text).not.toContain('/Prev');

    const entries = parseXrefEntries(text);
    if (inputXref.infoNum !== undefined) {
      expect(entries.get(inputXref.infoNum)?.type).toBe('f');
    }
  });

  it('OutputIntent에 /Info가 없고 /RegistryName은 프리셋에 있을 때만 기록한다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');

    const regOut = join(dir, 'reg.pdf');
    await stampPdfx1a(buildOptions(inputPath, regOut, {
      outputIntent: {
        ...OUTPUT_INTENT,
        info: 'Should never be written to a PDF/X-1a OutputIntent',
      },
    }));
    const regText = (await readFile(regOut)).toString('latin1');
    expect(regText).toContain('/RegistryName (http://www.color.org)');
    expect(regText).not.toContain('Should never be written');
    const regOiMatch = /\/OutputIntents \[(\d+) 0 R\]/.exec(regText);
    const regOiBody = new RegExp(`${regOiMatch?.[1]} 0 obj\\n<<\\n([\\s\\S]*?)\\n>>\\nendobj`).exec(regText);
    expect(regOiBody?.[1]).not.toContain('/Info');
    expect(regOiBody?.[1]).toContain('/RegistryName (http://www.color.org)');

    const unregOut = join(dir, 'unreg.pdf');
    await stampPdfx1a(buildOptions(inputPath, unregOut, {
      outputIntent: {
        outputConditionIdentifier: 'CustomPrintCond',
        outputCondition: 'Custom print condition',
        info: 'Custom print condition description',
        iccProfile: ICC_BYTES,
      },
    }));
    const unregText = (await readFile(unregOut)).toString('latin1');
    expect(unregText).not.toContain('/RegistryName');
    expect(unregText).not.toContain('Custom print condition description');
    expect(unregText).toContain('/DestOutputProfile ');
    const unregOiMatch = /\/OutputIntents \[(\d+) 0 R\]/.exec(unregText);
    const unregOiBody = new RegExp(`${unregOiMatch?.[1]} 0 obj\\n<<\\n([\\s\\S]*?)\\n>>\\nendobj`).exec(unregText);
    expect(unregOiBody?.[1]).not.toContain('/Info');
    expect(unregOiBody?.[1]).not.toContain('/RegistryName');

    // Both outputs are still loadable and their ICC bytes are byte-identical.
    const regDoc = await PDFDocument.load(await readFile(regOut));
    const oi = regDoc.catalog.lookup(PDFName.of('OutputIntents'), PDFArray).lookup(0, PDFDict);
    expect(oi.lookup(PDFName.of('Info'))).toBeUndefined();
    const icc = oi.lookup(PDFName.of('DestOutputProfile'));
    expect(icc).toBeInstanceOf(PDFRawStream);
    if (icc instanceof PDFRawStream) {
      expect(Buffer.from(icc.contents).equals(Buffer.from(ICC_BYTES))).toBe(true);
    }
  });

  it('모든 사용 중 xref 오프셋이 해당 번호의 `N 0 obj`를 가리킨다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    await stampPdfx1a(buildOptions(inputPath, outputPath));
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
      await stampPdfx1a(buildOptions(inputPath, outputPath));

      const bytes = await readFile(outputPath);
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(1);
      const entries = parseXrefEntries(bytes.toString('latin1'));
      const oldInfoNum = infoBeforeCatalog ? 1 : 4;
      expect(entries.get(oldInfoNum)?.type).toBe('f');
      for (const [objNum, entry] of entries) {
        if (entry.type !== 'n') continue;
        expect(bytes.subarray(entry.offset, entry.offset + 24).toString('latin1').startsWith(`${objNum} 0 obj`)).toBe(true);
      }
    }
  });

  it('미참조 구 Catalog /Metadata 객체를 xref에서 free로 제외한다', async () => {
    const dir = await tempDir();
    const inputDoc = await PDFDocument.create();
    inputDoc.addPage([200, 100]);
    const oldMetaRef = inputDoc.context.register(
      inputDoc.context.flateStream(Buffer.from('<x:xmpmeta/>', 'latin1'), {
        Type: 'Metadata',
        Subtype: 'XML',
      }),
    );
    inputDoc.catalog.set(PDFName.of('Metadata'), oldMetaRef);
    const oldMetaNum = Number.parseInt(oldMetaRef.toString(), 10);
    const inputPath = join(dir, 'old-metadata.pdf');
    await writeFile(inputPath, await inputDoc.save({ useObjectStreams: false }));
    const outputPath = join(dir, 'out.pdf');

    await stampPdfx1a(buildOptions(inputPath, outputPath));

    const bytes = await readFile(outputPath);
    const entries = parseXrefEntries(bytes.toString('latin1'));
    expect(entries.get(oldMetaNum)?.type).toBe('f');
    const outDoc = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(outDoc.catalog.lookup(PDFName.of('Metadata'))).toBeUndefined();
  });

  it('출력 Catalog에 포함되지 않는 구 Catalog 키에만 참조된 구 /Metadata도 xref에서 free로 제외한다', async () => {
    const dir = await tempDir();
    const inputDoc = await PDFDocument.create();
    inputDoc.addPage([200, 100]);
    const oldMetaRef = inputDoc.context.register(
      inputDoc.context.flateStream(Buffer.from('<x:xmpmeta/>', 'latin1'), {
        Type: 'Metadata',
        Subtype: 'XML',
      }),
    );
    inputDoc.catalog.set(PDFName.of('Metadata'), oldMetaRef);
    // ViewerPreferences는 SAFE_PRESERVED_CATALOG_KEYS에 속하지만 stampPdfx1a는 출력 Catalog에 기록하지 않는다.
    const vpDict = inputDoc.context.obj({});
    vpDict.set(PDFName.of('LegacyMetaRef'), oldMetaRef);
    inputDoc.catalog.set(PDFName.of('ViewerPreferences'), vpDict);

    const oldMetaNum = Number.parseInt(oldMetaRef.toString(), 10);
    const inputPath = join(dir, 'old-metadata-vp.pdf');
    await writeFile(inputPath, await inputDoc.save({ useObjectStreams: false }));
    const outputPath = join(dir, 'out.pdf');

    await stampPdfx1a(buildOptions(inputPath, outputPath));

    const bytes = await readFile(outputPath);
    const entries = parseXrefEntries(bytes.toString('latin1'));
    expect(entries.get(oldMetaNum)?.type).toBe('f');
    const outDoc = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(outDoc.catalog.lookup(PDFName.of('Metadata'))).toBeUndefined();
    expect(outDoc.catalog.lookup(PDFName.of('ViewerPreferences'))).toBeUndefined();
  });

  it('inputPath === outputPath, symlink/hardlink 별칭, /Prev, xref 스트림, 공백 제목을 거부한다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    await expect(stampPdfx1a(buildOptions(inputPath, inputPath))).rejects.toThrow('must differ');

    const symPath = join(dir, 'sym.pdf');
    await symlink(inputPath, symPath);
    await expect(stampPdfx1a(buildOptions(inputPath, symPath))).rejects.toThrow('must differ');

    const hardPath = join(dir, 'hard.pdf');
    await link(inputPath, hardPath);
    await expect(stampPdfx1a(buildOptions(inputPath, hardPath))).rejects.toThrow('must differ');

    // Blank documentTitle rejected before any file is written.
    await expect(stampPdfx1a(buildOptions(inputPath, join(dir, 'blank.pdf'), {
      documentTitle: '   ',
    }))).rejects.toThrow('documentTitle must not be empty');

    const original = await readFile(inputPath, 'latin1');
    const idx = original.lastIndexOf('trailer');
    const prevAdded = `${original.slice(0, idx)}trailer\n<< /Prev 10 ${original.slice(idx + 'trailer\n<<'.length)}`;
    const prevPath = join(dir, 'prev.pdf');
    await writeFile(prevPath, Buffer.from(prevAdded, 'latin1'));
    await expect(stampPdfx1a(buildOptions(prevPath, join(dir, 'out.pdf')))).rejects.toThrow('/Prev');

    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([100, 100]);
    const objStmPath = join(dir, 'objstm.pdf');
    await writeFile(objStmPath, await pdfDoc.save());
    await expect(stampPdfx1a(buildOptions(objStmPath, join(dir, 'out2.pdf')))).rejects.toThrow('useObjectStreams: false');
  });

  it('assertValidPdfx1aOutputIntent는 X-1a OutputIntent 계약을 검증한다', () => {
    expect(() => assertValidPdfx1aOutputIntent({
      outputConditionIdentifier: '   ',
      outputCondition: 'cond',
      iccProfile: ICC_BYTES,
    })).toThrow('outputConditionIdentifier must not be empty');

    expect(() => assertValidPdfx1aOutputIntent({
      outputConditionIdentifier: 'CustomCond',
      iccProfile: ICC_BYTES,
    })).toThrow('outputCondition is required when registryName is absent');

    expect(() => assertValidPdfx1aOutputIntent({
      outputConditionIdentifier: 'CustomCond',
      outputCondition: '   ',
      iccProfile: ICC_BYTES,
    })).toThrow('outputCondition is required when registryName is absent');

    expect(() => assertValidPdfx1aOutputIntent({
      outputConditionIdentifier: 'JC200103',
      registryName: 'http://example.invalid' as typeof ICC_REGISTRY_URL,
      iccProfile: ICC_BYTES,
    })).toThrow('registryName must be');

    expect(() => assertValidPdfx1aOutputIntent({
      outputConditionIdentifier: 'FOGRA39L',
      registryName: ICC_REGISTRY_URL,
      iccProfile: ICC_BYTES,
    })).toThrow('registry reference name');

    // Registered condition with no info is valid in X-1a.
    expect(() => assertValidPdfx1aOutputIntent({
      outputConditionIdentifier: 'JC200103',
      registryName: ICC_REGISTRY_URL,
      iccProfile: ICC_BYTES,
    })).not.toThrow();

    // Unregistered condition with outputCondition and no info is valid in X-1a.
    expect(() => assertValidPdfx1aOutputIntent({
      outputConditionIdentifier: 'CustomCond',
      outputCondition: 'Custom print condition',
      iccProfile: ICC_BYTES,
    })).not.toThrow();
  });

  it('X1A-F04: ICC v2만 허용하고 v4 프로파일은 stampPdfx1a와 OutputIntent 검증에서 거부한다', async () => {
    const toV4 = (bytes: Uint8Array): Uint8Array => {
      const copy = new Uint8Array(bytes);
      copy[8] = 0x04;
      copy[9] = 0x20;
      copy[10] = 0x00;
      copy[11] = 0x00;
      return copy;
    };
    const v4Intent: Pdfx4OutputIntent = { ...OUTPUT_INTENT, iccProfile: toV4(ICC_BYTES) };
    expect(() => assertValidPdfx1aOutputIntent(v4Intent)).toThrow(
      'PDF/X-1a OutputIntent ICC profile must be ICC v2 (got version 4.2.0)',
    );

    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    await expect(
      stampPdfx1a(buildOptions(inputPath, outputPath, { outputIntent: v4Intent })),
    ).rejects.toThrow(/ICC v2/);
    await expect(readFile(outputPath)).rejects.toThrow();
  });

  it('X1A-F04: 번들 CMYK ICC v2 프로파일 3종은 PDF/X-1a OutputIntent 검증을 통과한다', () => {
    const iccDir = dirname(ICC_PATH);
    for (const file of ['ISOcoated_v2_eci.icc', 'JapanColor2001Coated.icc', 'WAN-IFRAnewspaper26v5.icc']) {
      const iccProfile = new Uint8Array(readFileSync(resolve(iccDir, file)));
      expect(() => assertValidPdfx1aOutputIntent({
        outputConditionIdentifier: 'CustomCond',
        outputCondition: 'Custom print condition',
        iccProfile,
      })).not.toThrow();
    }
  });

  it('stampPdfx1a 오류 메시지는 stampPdfx1a 접두사를 사용한다', async () => {
    const dir = await tempDir();
    const inputPath = await createPdf(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    await expect(stampPdfx1a(buildOptions(inputPath, outputPath, { producer: '  ' })))
      .rejects.toThrow('stampPdfx1a: producer must not be empty');
    await expect(stampPdfx1a(buildOptions(inputPath, outputPath, { creator: '  ' })))
      .rejects.toThrow('stampPdfx1a: creator must not be empty');
    const raw = (await readFile(inputPath, 'latin1')).replace('/Type /Catalog', '/Type /Xatalog');
    const badCatalogPath = join(dir, 'bad-cat.pdf');
    await writeFile(badCatalogPath, Buffer.from(raw, 'latin1'));
    await expect(stampPdfx1a(buildOptions(badCatalogPath, outputPath)))
      .rejects.toThrow('stampPdfx1a: trailer /Root does not reference a /Catalog object');
  });
});
