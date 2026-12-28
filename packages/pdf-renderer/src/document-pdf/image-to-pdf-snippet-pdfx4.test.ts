import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFObject,
  StandardFonts,
  cmyk,
} from 'pdf-lib';
import { ICC_COLOR_SPACE_OFFSET, getIccProfileId } from '@publix/imaging';
import { mergePdfs } from './merge-pdfs.js';
import { makeMinimalIcc } from './__test__/icc-fixture.js';

const mocks = vi.hoisted(() => ({
  convertWriter: null as null | ((outputPath: string) => Promise<void>),
  probeWriter: null as null | ((outputPath: string) => Promise<void>),
  convertCalls: [] as Array<{ inputPath: string; outputPath: string; options: unknown }>,
}));

vi.mock('@publix/imaging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/imaging')>();
  return {
    ...actual,
    getImageMeta: vi.fn(async () => ({ width: 100, height: 100, dpi: 72 })),
    convertArtworkToProbePdf: vi.fn(async (_inputPath: string, outputPath: string) => {
      if (mocks.probeWriter !== null) {
        await mocks.probeWriter(outputPath);
        return;
      }
      throw new Error('probe should not be called for png');
    }),
    convertImageToPdf: vi.fn(async (inputPath: string, outputPath: string, _dpi: number, options?: unknown) => {
      mocks.convertCalls.push({ inputPath, outputPath, options });
      if (mocks.convertWriter !== null) await mocks.convertWriter(outputPath);
    }),
    extractClipPathAsSvg: vi.fn(async () => null),
    extractMaskChannelAsSvg: vi.fn(async () => null),
  };
});

const {
  imageToPdfSnippet,
  normalizeImageAlternatesForPdfx4,
  stripObjectMetadataStreams,
} = await import('./image-to-pdf-snippet.js');

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');
const ICC_BYTES = new Uint8Array(readFileSync(resolve(ICC_DIR, 'ISOcoated_v2_eci.icc')));
const ALT_ICC_BYTES = new Uint8Array(readFileSync(resolve(ICC_DIR, 'JapanColor2001Coated.icc')));

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'snippet-pdfx4-'));
  tempDirs.push(dir);
  return dir;
};

const snippetInput = { pageWidthMm: 25.4, pageHeightMm: 25.4, imageX: 0, imageY: 0, imageWidth: 25.4, imageHeight: 25.4 };
const artwork = {
  pdfx4: {
    outputIntentProfileId: getIccProfileId(ICC_BYTES),
    outputIntentIccProfile: ICC_BYTES,
  },
};

const badConvertedPdf = async (): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  // Standard font is not embedded → R-FONT-EMBED during lint.
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Hello', { x: 10, y: 10, font, size: 12, color: cmyk(0, 0, 0, 1) });
  return doc.save({ useObjectStreams: false });
};

const groupPdf = async (
  subtype: string,
  options: { isolated?: boolean; knockout?: boolean | null } = {},
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
  const ctx = doc.context;
  const csRef = ctx.register(PDFName.of('DeviceCMYK'));
  const group = PDFDict.withContext(ctx);
  group.set(PDFName.of('Type'), PDFName.of('Group'));
  group.set(PDFName.of('S'), PDFName.of(subtype));
  group.set(PDFName.of('I'), ctx.obj(options.isolated ?? true));
  if (options.knockout !== null) {
    group.set(PDFName.of('K'), ctx.obj(options.knockout ?? false));
  }
  group.set(PDFName.of('CS'), csRef);
  page.node.set(PDFName.of('Group'), group);
  return doc.save({ useObjectStreams: false });
};

const iccGroupPdf = async (
  mode: 'same-ref' | 'DeviceGray' | 'separate-ref' | 'indirect-cs-separate-ref',
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  const ctx = doc.context;
  const resourceIccRef = ctx.register(
    ctx.stream(ALT_ICC_BYTES, { N: 4, Alternate: 'DeviceCMYK' }),
  );
  const groupIccRef = mode === 'same-ref'
    ? resourceIccRef
    : ctx.register(
      ctx.stream(ALT_ICC_BYTES, {
        N: 4,
        Alternate: mode === 'DeviceGray' ? 'DeviceGray' : 'DeviceCMYK',
      }),
    );
  const resources = PDFDict.withContext(ctx);
  resources.set(
    PDFName.of('ColorSpace'),
    ctx.obj({ CS0: [PDFName.of('ICCBased'), resourceIccRef] }),
  );
  page.node.set(PDFName.of('Resources'), resources);
  page.node.set(
    PDFName.of('Contents'),
    ctx.register(ctx.stream(Buffer.from('/CS0 cs 0 0 0 1 scn 0 0 10 10 re f', 'latin1'))),
  );
  const group = PDFDict.withContext(ctx);
  group.set(PDFName.of('Type'), PDFName.of('Group'));
  group.set(PDFName.of('S'), PDFName.of('Transparency'));
  group.set(PDFName.of('I'), ctx.obj(false));
  group.set(PDFName.of('K'), ctx.obj(true));
  const csArray = ctx.obj([PDFName.of('ICCBased'), groupIccRef]);
  group.set(PDFName.of('CS'), mode === 'indirect-cs-separate-ref' ? ctx.register(csArray) : csArray);
  page.node.set(PDFName.of('Group'), group);
  return doc.save({ useObjectStreams: false });
};

const countIndirectIccArrays = (doc: PDFDocument): number => {
  let count = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFArray && obj.size() >= 2 && obj.lookup(0) === PDFName.of('ICCBased')) {
      count++;
    }
  }
  return count;
};

const countMatchingIccStreams = (doc: PDFDocument): number => {
  let count = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && Buffer.from(obj.contents).equals(Buffer.from(ALT_ICC_BYTES))) {
      count++;
    }
  }
  return count;
};

const spotPdf = async (): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  const resources = PDFDict.withContext(doc.context);
  resources.set(
    PDFName.of('ColorSpace'),
    doc.context.obj({
      CS1: [
        PDFName.of('Separation'),
        PDFName.of('SpotCMYK'),
        PDFName.of('DeviceCMYK'),
        doc.context.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 0, 0, 1], N: 1 }),
      ],
    }),
  );
  page.node.set(PDFName.of('Resources'), resources);
  page.node.set(
    PDFName.of('Contents'),
    doc.context.register(doc.context.stream(Buffer.from('/CS1 cs 0.5 scn 0 0 10 10 re f', 'latin1'))),
  );
  return doc.save({ useObjectStreams: false });
};

const countMetadataEntries = (doc: PDFDocument): number => {
  let count = 0;
  const visit = (node: unknown): void => {
    if (node instanceof PDFStream) {
      visit(node.dict);
      return;
    }
    if (node instanceof PDFDict) {
      if (node.get(PDFName.of('Metadata')) !== undefined) count++;
      for (const key of node.keys()) visit(node.get(key));
      return;
    }
    if (node instanceof PDFArray) {
      for (let i = 0; i < node.size(); i++) visit(node.get(i));
    }
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) visit(obj);
  return count;
};

const countMetadataTypeStreams = (doc: PDFDocument): number => {
  let count = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFStream)) continue;
    const typeValue = obj.dict.lookup(PDFName.of('Type'));
    if (typeValue instanceof PDFName && typeValue.decodeText() === 'Metadata') count++;
  }
  return count;
};

const getInnerForm = (doc: PDFDocument): PDFStream => {
  const resources = doc.getPage(0).node.Resources();
  const xobjects = resources?.lookup(PDFName.of('XObject'), PDFDict);
  const firstRef = xobjects?.values()[0];
  const form = doc.context.lookup(firstRef);
  expect(form).toBeInstanceOf(PDFStream);
  if (!(form instanceof PDFStream)) throw new Error('Expected embedded inner XObject to be a PDFStream');
  return form;
};

beforeEach(() => {
  mocks.convertWriter = null;
  mocks.convertCalls.length = 0;
});

describe('imageToPdfSnippet — PDF/X-4 artwork lint·그룹 보존', () => {
  it('artwork가 있고 변환 결과에 위반이 있으면 단일 호출로 Pdfx4Artwork·R-FONT-EMBED 실패한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'image.png');
    await writeFile(inputPath, 'dummy');
    const bad = await badConvertedPdf();
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, bad);
    await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow(
      /Pdfx4Artwork:.*R-FONT-EMBED/,
    );
    expect(mocks.convertCalls).toHaveLength(1);
  });

  it('spotColorPolicy: preserve 옵션을 변환과 린트에 전파한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'spot.png');
    await writeFile(inputPath, 'dummy');
    const bytes = await spotPdf();
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, bytes);

    const preserveArtwork = {
      pdfx4: { ...artwork.pdfx4, spotColorPolicy: 'preserve' as const },
    };
    const snippetPath = await imageToPdfSnippet(inputPath, snippetInput, { artwork: preserveArtwork });
    try {
      const actual = mocks.convertCalls[0]?.options as { pdfx4: Record<string, unknown> };
      const { outputIntentIccProfile: actualIcc, ...actualRest } = actual.pdfx4;
      const { outputIntentIccProfile: expectedIcc, ...expectedRest } = preserveArtwork.pdfx4;
      expect(actualRest).toEqual({ ...expectedRest, profile: 'pdfx4' });
      expect(actualIcc).toBe(expectedIcc);
      expect(snippetPath.length).toBeGreaterThan(0);
      const snippetText = (await readFile(snippetPath)).toString('latin1');
      expect(snippetText).toContain('/Separation');
      expect(snippetText).toContain('/SpotCMYK');
    } finally {
      await rm(snippetPath, { force: true });
    }

    await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow('R-CS-SPOT');
  });

  it('일반 모드에서는 AD-7만 적용하고 변환 결과 린트는 하지 않는다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'image.png');
    await writeFile(inputPath, 'dummy');
    const bad = await badConvertedPdf();
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, bad);
    const snippet = await imageToPdfSnippet(inputPath, snippetInput);
    try {
      const loaded = await PDFDocument.load(await readFile(snippet));
      expect(loaded.getPageCount()).toBe(1);
    } finally {
      await rm(snippet, { force: true });
    }
  });

  it('투명도 그룹의 /S·/I·/K와 간접 /CS가 내부 Form에 정확히 보존되고 외부 페이지에는 /Group이 없다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'image.png');
    await writeFile(inputPath, 'dummy');
    const bytes = await groupPdf('Transparency');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, bytes);
    const snippetPath = await imageToPdfSnippet(inputPath, snippetInput, { artwork });
    try {
      const snippetDoc = await PDFDocument.load(await readFile(snippetPath));
      // Outer snippet page must NOT have a /Group.
      expect(snippetDoc.getPage(0).node.get(PDFName.of('Group'))).toBeUndefined();

      const form = getInnerForm(snippetDoc);
      const group = form.dict.lookup(PDFName.of('Group'), PDFDict);
      expect(group.lookup(PDFName.of('S'))).toBe(PDFName.of('Transparency'));
      expect(group.lookup(PDFName.of('I'))?.toString()).toBe('true');
      expect(group.lookup(PDFName.of('K'))?.toString()).toBe('false');
      expect(group.lookup(PDFName.of('CS'))).toBe(PDFName.of('DeviceCMYK'));

      const otherDoc = await PDFDocument.create();
      const otherPage = otherDoc.addPage([100, 100]);
      otherPage.drawRectangle({ x: 0, y: 0, width: 5, height: 5, color: cmyk(0, 0, 0, 1) });
      const otherPath = join(dir, 'other.pdf');
      await writeFile(otherPath, await otherDoc.save({ useObjectStreams: false }));
      const classicSnippetPath = join(dir, 'snippet-classic.pdf');
      await writeFile(classicSnippetPath, await snippetDoc.save({ useObjectStreams: false }));
      const mergedPath = join(dir, 'merged.pdf');
      await mergePdfs({ inputPaths: [classicSnippetPath, otherPath], outputPath: mergedPath });
      const mergedDoc = await PDFDocument.load(await readFile(mergedPath));
      const mergedGroup = getInnerForm(mergedDoc).dict.lookup(PDFName.of('Group'), PDFDict);
      expect(mergedGroup.lookup(PDFName.of('S'))).toBe(PDFName.of('Transparency'));
      expect(mergedGroup.lookup(PDFName.of('CS'))).toBe(PDFName.of('DeviceCMYK'));
    } finally {
      await rm(snippetPath, { force: true });
    }
  });

  it('Transparency가 아닌 /Group은 내부 Form으로 복사하지 않는다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'image.png');
    await writeFile(inputPath, 'dummy');
    const bytes = await groupPdf('CustomGroup');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, bytes);
    const snippetPath = await imageToPdfSnippet(inputPath, snippetInput, { artwork });
    try {
      const snippetDoc = await PDFDocument.load(await readFile(snippetPath));
      const form = getInnerForm(snippetDoc);
      expect(form.dict.get(PDFName.of('Group'))).toBeUndefined();
    } finally {
      await rm(snippetPath, { force: true });
    }
  });

  it('.pdf 원본의 /Group /I false·/K true가 GS 변환 후 /I true·/K 누락되어도 복원된다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'orig.pdf');
    await writeFile(inputPath, await groupPdf('Transparency', { isolated: false, knockout: true }));
    const gsRewritten = await groupPdf('Transparency', { isolated: true, knockout: null });
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, gsRewritten);
    const snippetPath = await imageToPdfSnippet(inputPath, snippetInput, { artwork });
    try {
      const snippetDoc = await PDFDocument.load(await readFile(snippetPath));
      const form = getInnerForm(snippetDoc);
      const group = form.dict.lookup(PDFName.of('Group'), PDFDict);
      expect(group.lookup(PDFName.of('I'))?.toString()).toBe('false');
      expect(group.lookup(PDFName.of('K'))?.toString()).toBe('true');
    } finally {
      await rm(snippetPath, { force: true });
    }
  });

  it('.pdf 원본에 투명 연산자와 Transparency /Group이 있는데 GS 출력에서 /Group이 사라지면 Pdfx4Artwork 오류를 던진다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'orig-with-group.pdf');
    const origBytes = await groupPdf('Transparency', { isolated: false, knockout: true });
    const origDoc = await PDFDocument.load(origBytes);
    const origPage = origDoc.getPages()[0]!;
    const gsDict = origDoc.context.obj({ Type: 'ExtGState', ca: 0.5 });
    const resources = origPage.node.lookup(PDFName.of('Resources'), PDFDict) ?? origDoc.context.obj({});
    if (!(origPage.node.get(PDFName.of('Resources')))) origPage.node.set(PDFName.of('Resources'), resources);
    resources.set(PDFName.of('ExtGState'), origDoc.context.obj({ GS1: gsDict }));
    await writeFile(inputPath, await origDoc.save({ useObjectStreams: false }));

    const noGroupDoc = await PDFDocument.create();
    const p = noGroupDoc.addPage([100, 100]);
    p.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const noGroupBytes = await noGroupDoc.save({ useObjectStreams: false });
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, noGroupBytes);

    await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow(
      /Pdfx4Artwork:.*dropped transparency \/Group/,
    );
  });

  it('.pdf 원본이 투명 연산자가 없는 불투명 페이지일 때 GS가 /Group을 제거해도 통과한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'orig-opaque-group.pdf');
    await writeFile(inputPath, await groupPdf('Transparency', { isolated: false, knockout: true }));
    const noGroupDoc = await PDFDocument.create();
    const p = noGroupDoc.addPage([100, 100]);
    p.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const noGroupBytes = await noGroupDoc.save({ useObjectStreams: false });
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, noGroupBytes);

    const snippetPath = await imageToPdfSnippet(inputPath, snippetInput, { artwork });
    await rm(snippetPath, { force: true });
  });

  it('동일 /ICCBased 스트림은 재사용되고 고아 스트림이 남지 않으며 /Alternate가 다르면 병합하지 않는다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'icc-same.png');
    await writeFile(inputPath, 'dummy');
    const sameBytes = await iccGroupPdf('same-ref');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, sameBytes);
    const sameSnippet = await imageToPdfSnippet(inputPath, snippetInput, { artwork });
    try {
      const sameDoc = await PDFDocument.load(await readFile(sameSnippet));
      expect(countMatchingIccStreams(sameDoc)).toBe(1);
      const form = getInnerForm(sameDoc);
      const group = form.dict.lookup(PDFName.of('Group'), PDFDict);
      const groupCs = group.lookup(PDFName.of('CS'), PDFArray);
      const groupIccRef = groupCs.get(1);
      const resCs = form.dict
        .lookup(PDFName.of('Resources'), PDFDict)
        .lookup(PDFName.of('ColorSpace'), PDFDict)
        .lookup(PDFName.of('CS0'), PDFArray);
      expect(groupIccRef).toBeInstanceOf(PDFRef);
      expect(groupIccRef?.toString()).toBe(resCs.get(1)?.toString());
    } finally {
      await rm(sameSnippet, { force: true });
    }

    const diffPath = join(dir, 'icc-diff.png');
    await writeFile(diffPath, 'dummy');
    const diffBytes = await iccGroupPdf('DeviceGray');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, diffBytes);
    const diffSnippet = await imageToPdfSnippet(diffPath, snippetInput, { artwork });
    try {
      const diffDoc = await PDFDocument.load(await readFile(diffSnippet));
      expect(countMatchingIccStreams(diffDoc)).toBe(2);
      const form = getInnerForm(diffDoc);
      const group = form.dict.lookup(PDFName.of('Group'), PDFDict);
      const groupCs = group.lookup(PDFName.of('CS'), PDFArray);
      const groupIccRef = groupCs.get(1);
      const resCs = form.dict
        .lookup(PDFName.of('Resources'), PDFDict)
        .lookup(PDFName.of('ColorSpace'), PDFDict)
        .lookup(PDFName.of('CS0'), PDFArray);
      expect(groupIccRef?.toString()).not.toBe(resCs.get(1)?.toString());
    } finally {
      await rm(diffSnippet, { force: true });
    }
  });

  it('별도 간접 ICC 스트림 2개가 동일하면 병합되고, 간접 /Group /CS 배열과 중복 스트림이 모두 삭제된다', async () => {
    const dir = await tempDir();

    // (a) Direct /CS array referencing a separate identical indirect ICC stream.
    const separatePath = join(dir, 'icc-separate.png');
    await writeFile(separatePath, 'dummy');
    const separateBytes = await iccGroupPdf('separate-ref');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, separateBytes);
    const separateSnippet = await imageToPdfSnippet(separatePath, snippetInput, { artwork });
    try {
      const sepDoc = await PDFDocument.load(await readFile(separateSnippet));
      expect(countMatchingIccStreams(sepDoc)).toBe(1);
      const form = getInnerForm(sepDoc);
      const groupCs = form.dict.lookup(PDFName.of('Group'), PDFDict).lookup(PDFName.of('CS'), PDFArray);
      const resCs = form.dict
        .lookup(PDFName.of('Resources'), PDFDict)
        .lookup(PDFName.of('ColorSpace'), PDFDict)
        .lookup(PDFName.of('CS0'), PDFArray);
      expect(groupCs.get(1)?.toString()).toBe(resCs.get(1)?.toString());
    } finally {
      await rm(separateSnippet, { force: true });
    }

    // (b) Indirect /Group /CS PDFArray referencing a separate identical indirect ICC stream.
    const indirectPath = join(dir, 'icc-indirect-cs.png');
    await writeFile(indirectPath, 'dummy');
    const indirectBytes = await iccGroupPdf('indirect-cs-separate-ref');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, indirectBytes);
    const indirectSnippet = await imageToPdfSnippet(indirectPath, snippetInput, { artwork });
    try {
      const indDoc = await PDFDocument.load(await readFile(indirectSnippet));
      expect(countMatchingIccStreams(indDoc)).toBe(1);
      expect(countIndirectIccArrays(indDoc)).toBe(0);
      const form = getInnerForm(indDoc);
      const groupDict = form.dict.lookup(PDFName.of('Group'), PDFDict);
      expect(groupDict.get(PDFName.of('CS'))).toBeInstanceOf(PDFArray);
      const groupCs = groupDict.lookup(PDFName.of('CS'), PDFArray);
      const resCs = form.dict
        .lookup(PDFName.of('Resources'), PDFDict)
        .lookup(PDFName.of('ColorSpace'), PDFDict)
        .lookup(PDFName.of('CS0'), PDFArray);
      expect(groupCs.get(1)?.toString()).toBe(resCs.get(1)?.toString());
    } finally {
      await rm(indirectSnippet, { force: true });
    }
  });

  it('EncryptedPDFError는 R-ENCRYPT로 매핑하고 메시지에 encrypt만 포함된 일반 오류는 그대로 전파한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'enc.png');
    await writeFile(inputPath, 'dummy');
    const bytes = await spotPdf();
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, bytes);

    const loadSpy = vi.spyOn(PDFDocument, 'load').mockRejectedValueOnce(new EncryptedPDFError());
    try {
      await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow(
        /Pdfx4Artwork:.*R-ENCRYPT/,
      );
    } finally {
      loadSpy.mockRestore();
    }

    const nonEncError = new Error('corrupt encrypt metadata header');
    const loadSpy2 = vi.spyOn(PDFDocument, 'load').mockRejectedValueOnce(nonEncError);
    try {
      await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toBe(nonEncError);
    } finally {
      loadSpy2.mockRestore();
    }
  });

  it('.pdf 원본은 RGB 검사와 /Group 복원을 위해 1회만 파싱하고, 로드 실패 시 변환 없이 오류를 던진다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'orig.pdf');
    await writeFile(inputPath, await groupPdf('Transparency', { isolated: false, knockout: true }));
    const gsBytes = await groupPdf('Transparency', { isolated: true, knockout: null });
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, gsBytes);

    const origLoad = PDFDocument.load.bind(PDFDocument);
    let loadCalls = 0;
    const okSpy = vi.spyOn(PDFDocument, 'load').mockImplementation(async (data, options) => {
      loadCalls++;
      return origLoad(data, options);
    });
    let outPath: string | undefined;
    try {
      outPath = await imageToPdfSnippet(inputPath, snippetInput, { artwork });
      expect(existsSync(outPath)).toBe(true);
      // Single-read contract: original PDF once (inspectPdfFileRgb) + converted artwork once.
      expect(loadCalls).toBe(2);
    } finally {
      okSpy.mockRestore();
      if (outPath !== undefined) await rm(outPath, { force: true });
    }

    const beforeFailConverts = mocks.convertCalls.length;
    const failSpy = vi.spyOn(PDFDocument, 'load').mockRejectedValueOnce(new Error('corrupt original pdf'));
    try {
      await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow(
        /ArtworkColor:.*corrupt original pdf/,
      );
      expect(mocks.convertCalls.length).toBe(beforeFailConverts);
    } finally {
      failSpy.mockRestore();
    }
  });

  it('.pdf 원본의 /Group /CS가 GS 변환 후 드롭되거나 비호환 색공간으로 바뀌면 오류를 던진다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'orig-cs.pdf');
    await writeFile(inputPath, await groupPdf('Transparency', { isolated: false, knockout: true }));

    const flippedDoc = await PDFDocument.create();
    const p = flippedDoc.addPage([100, 100]);
    p.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const flippedGroup = PDFDict.withContext(flippedDoc.context);
    flippedGroup.set(PDFName.of('Type'), PDFName.of('Group'));
    flippedGroup.set(PDFName.of('S'), PDFName.of('Transparency'));
    flippedGroup.set(PDFName.of('I'), flippedDoc.context.obj(true));
    flippedGroup.set(PDFName.of('CS'), PDFName.of('DeviceGray'));
    p.node.set(PDFName.of('Group'), flippedGroup);
    const flippedBytes = await flippedDoc.save({ useObjectStreams: false });
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, flippedBytes);
    await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow(
      /altered transparency \/Group \/CS incompatibly/,
    );

    const droppedCsDoc = await PDFDocument.create();
    const p2 = droppedCsDoc.addPage([100, 100]);
    p2.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const droppedGroup = PDFDict.withContext(droppedCsDoc.context);
    droppedGroup.set(PDFName.of('Type'), PDFName.of('Group'));
    droppedGroup.set(PDFName.of('S'), PDFName.of('Transparency'));
    droppedGroup.set(PDFName.of('I'), droppedCsDoc.context.obj(true));
    p2.node.set(PDFName.of('Group'), droppedGroup);
    const droppedBytes = await droppedCsDoc.save({ useObjectStreams: false });
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, droppedBytes);
    const lintMod = await import('./pdfx4/lint-pdf-doc.js');
    const lintSpy = vi.spyOn(lintMod, 'lintPdfx4ArtworkFile').mockResolvedValueOnce([]);
    try {
      await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow(
        /dropped transparency \/Group \/CS/,
      );
    } finally {
      lintSpy.mockRestore();
    }
  });

  it('3채널 ICCBased /Group /CS에서 Lab 과 RGB 프로파일을 구분해 비호환 변환을 거부한다', async () => {
    const make3ChIccGroupPdf = async (colorSpaceSig: 'Lab ' | 'RGB '): Promise<Uint8Array> => {
      const icc = new Uint8Array(makeMinimalIcc('prtr', colorSpaceSig));
      const doc = await PDFDocument.create();
      const page = doc.addPage([100, 100]);
      page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
      const ctx = doc.context;
      const iccRef = ctx.register(ctx.flateStream(icc, { N: 3 }));
      const group = PDFDict.withContext(ctx);
      group.set(PDFName.of('Type'), PDFName.of('Group'));
      group.set(PDFName.of('S'), PDFName.of('Transparency'));
      group.set(PDFName.of('I'), ctx.obj(false));
      group.set(PDFName.of('CS'), ctx.obj([PDFName.of('ICCBased'), iccRef]));
      page.node.set(PDFName.of('Group'), group);
      return doc.save({ useObjectStreams: false });
    };

    const dir = await tempDir();
    const labInputPath = join(dir, 'orig-lab-group.pdf');
    await writeFile(labInputPath, await make3ChIccGroupPdf('Lab '));

    // Lab (N=3) rewritten to RGB (N=3) must be rejected (never conflated by /N alone).
    const rgbGroupBytes = await make3ChIccGroupPdf('RGB ');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, rgbGroupBytes);
    await expect(imageToPdfSnippet(labInputPath, snippetInput, { artwork })).rejects.toThrow(
      /altered transparency \/Group \/CS incompatibly.*original=Lab, normalized=RGB/,
    );

    // Lab (N=3) preserved as Lab (N=3) succeeds.
    const labGroupBytes = await make3ChIccGroupPdf('Lab ');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, labGroupBytes);
    const okSnippet = await imageToPdfSnippet(labInputPath, snippetInput, { artwork });
    await rm(okSnippet, { force: true });
  });

  it('투명도 /Group /ICCBased 프로파일이 손상되었으면 Pdfx4Artwork 오류를 명시적으로 전파한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'orig-group-icc.pdf');
    const validIcc = new Uint8Array(ALT_ICC_BYTES);
    Buffer.from(validIcc.buffer, validIcc.byteOffset, validIcc.byteLength).write('CMYK', ICC_COLOR_SPACE_OFFSET, 'latin1');

    const makeIccGroupPdf = async (iccBytes: Uint8Array): Promise<Uint8Array> => {
      const doc = await PDFDocument.create();
      const page = doc.addPage([100, 100]);
      page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
      const ctx = doc.context;
      const iccRef = ctx.register(ctx.flateStream(iccBytes, { N: 4 }));
      const group = PDFDict.withContext(ctx);
      group.set(PDFName.of('Type'), PDFName.of('Group'));
      group.set(PDFName.of('S'), PDFName.of('Transparency'));
      group.set(PDFName.of('I'), ctx.obj(false));
      group.set(PDFName.of('CS'), ctx.obj([PDFName.of('ICCBased'), iccRef]));
      page.node.set(PDFName.of('Group'), group);
      return doc.save({ useObjectStreams: false });
    };

    await writeFile(inputPath, await makeIccGroupPdf(validIcc));
    const corruptBytes = await makeIccGroupPdf(new Uint8Array([1, 2, 3, 4]));
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, corruptBytes);
    // First confirm lint rejects corrupt ICC streams in normal flow.
    await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow(
      /Pdfx4Artwork:.*R-CS-UNKNOWN/,
    );
    // Then bypass lint once to prove classifyGroupColorSpace itself propagates corrupt ICC errors strictly.
    const lintMod = await import('./pdfx4/lint-pdf-doc.js');
    const lintSpy = vi.spyOn(lintMod, 'lintPdfx4ArtworkFile').mockResolvedValueOnce([]);
    try {
      await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow(
        /Pdfx4Artwork:.*failed to inspect transparency \/Group \/ICCBased profile/,
      );
    } finally {
      lintSpy.mockRestore();
    }
  });

  it('WU-XP4-13: artworkProfile을 변환 호출 전에 계산해 convertImageToPdf pdfx4.profile로 전달한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'profile-precedence.png');
    await writeFile(inputPath, 'dummy');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, await badConvertedPdf());
    try {
      await expect(
        imageToPdfSnippet(inputPath, snippetInput, {
          artwork: { pdfx4: { ...artwork.pdfx4, profile: 'pdfx4' as const } },
          profile: 'pdfx1a',
        }),
      ).rejects.toThrow(/Pdfx1aArtwork:/);
      expect(mocks.convertCalls).toHaveLength(1);
      expect(mocks.convertCalls[0]?.options).toMatchObject({
        pdfx4: { profile: 'pdfx1a' },
      });

      mocks.convertCalls.length = 0;
      await expect(
        imageToPdfSnippet(inputPath, snippetInput, {
          artwork: { pdfx4: { ...artwork.pdfx4, profile: 'pdfx1a' as const } },
          profile: 'pdfx4',
        }),
      ).rejects.toThrow(/Pdfx4Artwork:/);
      expect(mocks.convertCalls).toHaveLength(1);
      expect(mocks.convertCalls[0]?.options).toMatchObject({
        pdfx4: { profile: 'pdfx4' },
      });
    } finally {
      mocks.convertWriter = null;
    }
  });

  it('WU-XP3-12: options.profile이 artwork.pdfx4.profile보다 우선한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'precedence.png');
    await writeFile(inputPath, 'dummy');
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, await badConvertedPdf());
    try {
      await expect(
        imageToPdfSnippet(inputPath, snippetInput, {
          artwork: { pdfx4: { ...artwork.pdfx4, profile: 'pdfx4' as const } },
          profile: 'pdfx1a',
        }),
      ).rejects.toThrow(/Pdfx1aArtwork:/);
    } finally {
      mocks.convertWriter = null;
    }
  });

  it('X1A-F01: 미사용 /ICCBased 리소스가 있는 PDF/X-1a 아트워크는 정리된 바이트로 린트를 통과한다', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'orphan-icc.pdf');
    const makeOrphanIccPdf = async (): Promise<Uint8Array> => {
      const doc = await PDFDocument.create();
      const page = doc.addPage([100, 100]);
      const ctx = doc.context;
      const iccRef = ctx.register(ctx.flateStream(ICC_BYTES, { N: 4 }));
      const resources = PDFDict.withContext(ctx);
      resources.set(
        PDFName.of('ColorSpace'),
        ctx.obj({ CS_ORPHAN: [PDFName.of('ICCBased'), iccRef] }),
      );
      page.node.set(PDFName.of('Resources'), resources);
      page.node.set(
        PDFName.of('Contents'),
        ctx.register(ctx.stream(Buffer.from('0 0 0 1 k 0 0 10 10 re f', 'latin1'))),
      );
      return doc.save({ useObjectStreams: false });
    };
    const rawBytes = await makeOrphanIccPdf();
    await writeFile(inputPath, rawBytes);
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, rawBytes);

    const x1aArtwork = { pdfx4: { ...artwork.pdfx4, profile: 'pdfx1a' as const } };
    const { lintPdfx4ArtworkFile } = await import('./pdfx4/lint-pdf-doc.js');
    const rawViolations = await lintPdfx4ArtworkFile(rawBytes, {
      outputIntentProfileId: artwork.pdfx4.outputIntentProfileId,
      profile: 'pdfx1a',
      outputIntentColorSpace: 'DeviceCMYK',
    });
    expect(rawViolations.map((v) => v.ruleId)).toContain('R-X1A-CS-ALLOW');

    const snippetPath = await imageToPdfSnippet(inputPath, snippetInput, { artwork: x1aArtwork });
    try {
      const snippetDoc = await PDFDocument.load(await readFile(snippetPath));
      expect(snippetDoc.getPageCount()).toBe(1);
      const snippetRaw = (await readFile(snippetPath)).toString('latin1');
      expect(snippetRaw).not.toContain('CS_ORPHAN');
    } finally {
      await rm(snippetPath, { force: true });
    }
  });
});

describe('WP-06: normalized EPS transparency /Group /RGB rejection', () => {
  it('throws when a normalized EPS Ghostscript output has /Group /CS /DeviceRGB', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'legacy.eps');
    await writeFile(inputPath, 'dummy');

    const probeDoc = await PDFDocument.create();
    const probePage = probeDoc.addPage([100, 100]);
    probePage.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const probeBytes = await probeDoc.save({ useObjectStreams: false });
    mocks.probeWriter = async (outputPath) => writeFile(outputPath, probeBytes);

    const rgbGroupDoc = await PDFDocument.create();
    const rgbPage = rgbGroupDoc.addPage([100, 100]);
    rgbPage.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const rgbGroup = PDFDict.withContext(rgbGroupDoc.context);
    rgbGroup.set(PDFName.of('Type'), PDFName.of('Group'));
    rgbGroup.set(PDFName.of('S'), PDFName.of('Transparency'));
    rgbGroup.set(PDFName.of('CS'), PDFName.of('DeviceRGB'));
    rgbPage.node.set(PDFName.of('Group'), rgbGroup);
    const rgbGroupBytes = await rgbGroupDoc.save({ useObjectStreams: false });
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, rgbGroupBytes);

    const lintMod = await import('./pdfx4/lint-pdf-doc.js');
    const lintSpy = vi.spyOn(lintMod, 'lintPdfx4ArtworkFile').mockResolvedValue([]);
    try {
      await expect(imageToPdfSnippet(inputPath, snippetInput, { artwork })).rejects.toThrow(
        /normalized EPS transparency \/Group \/CS is RGB/,
      );
    } finally {
      lintSpy.mockRestore();
      mocks.probeWriter = null;
      mocks.convertWriter = null;
    }
  });
});


describe('EX-F05: normalizeImageAlternatesForPdfx4 indirect reference chains', () => {
  it('removes DefaultForPrinting true through two-hop indirect Alternates, entries, and values', async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const entryDict = ctx.obj({ DefaultForPrinting: ctx.obj(true) });
    const entryRef1 = ctx.register(entryDict);
    const entryRef2 = ctx.register(entryRef1);
    const alternatesArray = ctx.obj([entryRef2]);
    const alternatesRef1 = ctx.register(alternatesArray);
    const alternatesRef2 = ctx.register(alternatesRef1);
    const image = ctx.stream(Buffer.from([0]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceRGB',
    });
    image.dict.set(PDFName.of('Alternates'), alternatesRef2);
    ctx.register(image);
    expect(normalizeImageAlternatesForPdfx4(doc)).toBe(1);
    expect(entryDict.get(PDFName.of('DefaultForPrinting'))).toBeUndefined();
  });

  it('stops on cyclic or over-depth indirect chains without throwing', async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const cyclicRef = ctx.nextRef();
    ctx.assign(cyclicRef, cyclicRef);
    const entryDict = ctx.obj({ DefaultForPrinting: ctx.obj(true) });
    entryDict.set(PDFName.of('DefaultForPrinting'), cyclicRef);
    const alternatesArray = ctx.obj([entryDict]);
    const image = ctx.stream(Buffer.from([0]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceRGB',
    });
    image.dict.set(PDFName.of('Alternates'), alternatesArray);
    ctx.register(image);
    expect(normalizeImageAlternatesForPdfx4(doc)).toBe(0);
    expect(entryDict.get(PDFName.of('DefaultForPrinting'))).toBeDefined();
  });

  it('stops cleanly when an indirect DefaultForPrinting chain exceeds 16 hops (EX-G07)', async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    let current: PDFObject = ctx.obj(true);
    for (let i = 0; i < 18; i += 1) {
      current = ctx.register(current);
    }
    const entryDict = ctx.obj({ DefaultForPrinting: current });
    const alternatesArray = ctx.obj([entryDict]);
    const image = ctx.stream(Buffer.from([0]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceRGB',
    });
    image.dict.set(PDFName.of('Alternates'), alternatesArray);
    ctx.register(image);
    expect(normalizeImageAlternatesForPdfx4(doc)).toBe(0);
    expect(entryDict.get(PDFName.of('DefaultForPrinting'))).toBeDefined();
  });
});


describe('EX-F07: EPS transparency /Group /CS target colour-space matrix', () => {
  const makeGroupPdf = async (groupCs: 'DeviceRGB' | 'DeviceGray' | 'DeviceCMYK'): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const group = PDFDict.withContext(doc.context);
    group.set(PDFName.of('Type'), PDFName.of('Group'));
    group.set(PDFName.of('S'), PDFName.of('Transparency'));
    group.set(PDFName.of('CS'), PDFName.of(groupCs));
    page.node.set(PDFName.of('Group'), group);
    return doc.save({ useObjectStreams: false });
  };

  const runEpsCase = async (
    groupCs: 'DeviceRGB' | 'DeviceGray' | 'DeviceCMYK',
    targetColorSpace: 'CMYK' | 'Gray' | 'RGB' | undefined,
  ): Promise<void> => {
    const dir = await tempDir();
    const inputPath = join(dir, 'legacy.eps');
    await writeFile(inputPath, 'dummy');
    const probeDoc = await PDFDocument.create();
    const probePage = probeDoc.addPage([100, 100]);
    probePage.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const probeBytes = await probeDoc.save({ useObjectStreams: false });
    mocks.probeWriter = async (outputPath) => writeFile(outputPath, probeBytes);
    const groupBytes = await makeGroupPdf(groupCs);
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, groupBytes);
    const lintMod = await import('./pdfx4/lint-pdf-doc.js');
    const lintSpy = vi.spyOn(lintMod, 'lintPdfx4ArtworkFile').mockResolvedValue([]);
    const caseArtwork = targetColorSpace === undefined
      ? artwork
      : { pdfx4: { ...artwork.pdfx4, targetColorSpace } };
    try {
      await imageToPdfSnippet(inputPath, snippetInput, { artwork: caseArtwork });
    } finally {
      lintSpy.mockRestore();
      mocks.probeWriter = null;
      mocks.convertWriter = null;
    }
  };

  it('rejects every mismatched EPS /Group /CS against the requested target colour space', async () => {
    const mismatches: Array<
      ['DeviceCMYK' | 'DeviceGray' | 'DeviceRGB', 'CMYK' | 'Gray' | 'RGB', string]
    > = [
      ['DeviceRGB', 'CMYK', 'CMYK'],
      ['DeviceGray', 'CMYK', 'CMYK'],
      ['DeviceRGB', 'Gray', 'Gray'],
      ['DeviceCMYK', 'Gray', 'Gray'],
      ['DeviceCMYK', 'RGB', 'RGB'],
      ['DeviceGray', 'RGB', 'RGB'],
    ];
    for (const [groupCs, target, expected] of mismatches) {
      await expect(runEpsCase(groupCs, target)).rejects.toThrow(
        new RegExp(`normalized EPS transparency /Group /CS is ${groupCs.replace('Device', '')}.*expected ${expected}`),
      );
    }
  });

  it('accepts matching EPS /Group /CS for CMYK, Gray, and RGB targets', async () => {
    await expect(runEpsCase('DeviceCMYK', 'CMYK')).resolves.toBeUndefined();
    await expect(runEpsCase('DeviceGray', 'Gray')).resolves.toBeUndefined();
    await expect(runEpsCase('DeviceRGB', 'RGB')).resolves.toBeUndefined();
  });
});

describe('WU-02: object-level /Metadata stream stripping', () => {
  it('removes /Metadata entries and orphan /Type /Metadata streams from all object kinds while preserving other streams', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const makeMetadataStream = (): PDFRawStream =>
      ctx.flateStream(Buffer.from('<x:xmpmeta xmlns:x="adobe:ns:meta/"/>', 'latin1'), {
        Type: 'Metadata',
        Subtype: 'XML',
      });
    const firstMeta = makeMetadataStream();
    expect(firstMeta.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('FlateDecode'));

    const imageMetaRef = ctx.register(makeMetadataStream());
    const formMetaRef = ctx.register(makeMetadataStream());
    const iccMetaRef = ctx.register(makeMetadataStream());
    const pageMetaRef = ctx.register(makeMetadataStream());
    const nestedMetaRef = ctx.register(makeMetadataStream());
    const orphanMetaRef = ctx.register(makeMetadataStream());
    const imageBytes = Buffer.from([1, 2, 3, 4]);
    const iccBytes = ICC_BYTES;
    const contentBytes = Buffer.from('0 0 0 1 k 0 0 10 10 re f', 'latin1');

    const imageStream = ctx.stream(imageBytes, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceCMYK',
      Metadata: imageMetaRef,
      DecodeParms: ctx.obj({ Nested: { Metadata: nestedMetaRef } }),
    });
    const imageRef = ctx.register(imageStream);
    const formBytes = Buffer.from('0 0 0 1 k 0 0 10 10 re f', 'latin1');
    const formStream = ctx.stream(formBytes, {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, 0, 100, 100],
      Metadata: formMetaRef,
    });
    const formRef = ctx.register(formStream);
    const iccStream = ctx.stream(iccBytes, { N: 4, Metadata: iccMetaRef });
    const iccRef = ctx.register(iccStream);
    const contentStream = ctx.stream(contentBytes);
    const contentRef = ctx.register(contentStream);
    page.node.set(PDFName.of('Contents'), contentRef);
    page.node.set(PDFName.of('Metadata'), pageMetaRef);
    const resources = PDFDict.withContext(ctx);
    resources.set(PDFName.of('XObject'), ctx.obj({ Im1: imageRef, Fm1: formRef }));
    resources.set(PDFName.of('ColorSpace'), ctx.obj({ CS1: [PDFName.of('ICCBased'), iccRef] }));
    page.node.set(PDFName.of('Resources'), resources);

    const removed = stripObjectMetadataStreams(doc);

    expect(removed).toBeGreaterThanOrEqual(6);
    expect(countMetadataEntries(doc)).toBe(0);
    expect(countMetadataTypeStreams(doc)).toBe(0);
    const liveRefs = new Set(doc.context.enumerateIndirectObjects().map(([ref]) => ref.toString()));
    for (const ref of [imageMetaRef, formMetaRef, iccMetaRef, pageMetaRef, nestedMetaRef, orphanMetaRef]) {
      expect(liveRefs.has(ref.toString())).toBe(false);
    }
    expect(Buffer.from(imageStream.contents).equals(imageBytes)).toBe(true);
    expect(Buffer.from(formStream.contents).equals(formBytes)).toBe(true);
    expect(Buffer.from(iccStream.contents).equals(Buffer.from(iccBytes))).toBe(true);
    expect(Buffer.from(contentStream.contents).equals(contentBytes)).toBe(true);
    expect(liveRefs.has(imageRef.toString())).toBe(true);
    expect(liveRefs.has(formRef.toString())).toBe(true);
    expect(liveRefs.has(iccRef.toString())).toBe(true);
    expect(liveRefs.has(contentRef.toString())).toBe(true);
  });

  it('returns 0 and leaves a document without /Metadata unchanged', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const contentRef = doc.context.register(doc.context.stream(Buffer.from('q Q', 'latin1')));
    page.node.set(PDFName.of('Contents'), contentRef);
    const beforeRefs = doc.context.enumerateIndirectObjects().map(([ref]) => ref.toString());
    const beforeContents = Buffer.from(
      (doc.context.lookup(contentRef) as PDFRawStream).contents,
    );

    expect(stripObjectMetadataStreams(doc)).toBe(0);

    expect(doc.context.enumerateIndirectObjects().map(([ref]) => ref.toString())).toEqual(beforeRefs);
    expect(Buffer.from((doc.context.lookup(contentRef) as PDFRawStream).contents).equals(beforeContents)).toBe(true);
  });

  it('imageToPdfSnippet strips compressed object-level /Metadata from normalized Image and Form XObjects', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'object-metadata.png');
    await writeFile(inputPath, 'dummy');
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const ctx = doc.context;
    const makeMetadataStream = (): PDFRawStream =>
      ctx.flateStream(Buffer.from('<x:xmpmeta/>', 'latin1'), { Type: 'Metadata', Subtype: 'XML' });
    const imageMetaRef = ctx.register(makeMetadataStream());
    const formMetaRef = ctx.register(makeMetadataStream());
    const imageRef = ctx.register(ctx.flateStream(Buffer.from([0, 0, 0, 255]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceCMYK',
      Metadata: imageMetaRef,
    }));
    const formRef = ctx.register(ctx.stream(Buffer.from('0 0 0 1 k 0 0 10 10 re f', 'latin1'), {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, 0, 100, 100],
      Metadata: formMetaRef,
    }));
    const resources = page.node.lookup(PDFName.of('Resources'), PDFDict) ?? PDFDict.withContext(ctx);
    resources.set(PDFName.of('XObject'), ctx.obj({ Im1: imageRef, Fm1: formRef }));
    page.node.set(PDFName.of('Resources'), resources);
    const convertedBytes = await doc.save({ useObjectStreams: false });
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, convertedBytes);

    const snippetPath = await imageToPdfSnippet(inputPath, snippetInput, { artwork });
    try {
      const snippetDoc = await PDFDocument.load(await readFile(snippetPath), { updateMetadata: false });
      expect(countMetadataEntries(snippetDoc)).toBe(0);
      expect(countMetadataTypeStreams(snippetDoc)).toBe(0);
    } finally {
      await rm(snippetPath, { force: true });
      mocks.convertWriter = null;
    }
  });

  it('imageToPdfSnippet strips compressed /Metadata from ICC streams copied with a transparency /Group', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'orig-group-icc-metadata.pdf');
    const makeGroupIccPdf = async (withMetadata: boolean): Promise<Uint8Array> => {
      const doc = await PDFDocument.create();
      const page = doc.addPage([100, 100]);
      page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
      const ctx = doc.context;
      const iccRef = ctx.register(ctx.flateStream(
        ALT_ICC_BYTES,
        withMetadata
          ? {
              N: 4,
              Metadata: ctx.register(
                ctx.flateStream(Buffer.from('<x:xmpmeta/>', 'latin1'), { Type: 'Metadata', Subtype: 'XML' }),
              ),
            }
          : { N: 4 },
      ));
      const group = PDFDict.withContext(ctx);
      group.set(PDFName.of('Type'), PDFName.of('Group'));
      group.set(PDFName.of('S'), PDFName.of('Transparency'));
      group.set(PDFName.of('I'), ctx.obj(true));
      group.set(PDFName.of('K'), ctx.obj(false));
      group.set(PDFName.of('CS'), ctx.obj([PDFName.of('ICCBased'), iccRef]));
      page.node.set(PDFName.of('Group'), group);
      return doc.save({ useObjectStreams: false });
    };

    await writeFile(inputPath, await makeGroupIccPdf(true));
    const gsBytes = await makeGroupIccPdf(true);
    mocks.convertWriter = async (outputPath) => writeFile(outputPath, gsBytes);

    const snippetPath = await imageToPdfSnippet(inputPath, snippetInput, { artwork });
    try {
      const snippetDoc = await PDFDocument.load(await readFile(snippetPath), { updateMetadata: false });
      expect(countMetadataEntries(snippetDoc)).toBe(0);
      expect(countMetadataTypeStreams(snippetDoc)).toBe(0);
      const form = getInnerForm(snippetDoc);
      const groupCs = form.dict.lookup(PDFName.of('Group'), PDFDict).lookup(PDFName.of('CS'), PDFArray);
      expect(groupCs.lookup(0)).toBe(PDFName.of('ICCBased'));
      expect(groupCs.lookup(1)).toBeInstanceOf(PDFRawStream);
    } finally {
      await rm(snippetPath, { force: true });
      mocks.convertWriter = null;
    }
  });
});
