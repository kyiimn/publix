import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPdfx4OutputIntent } from './pdfx4/output-intent-presets.js';
import { renderPdf } from './render-pdf.js';
import { PDFX1A_FLATTEN_TIMEOUT_MS, type Pdfx1aOptions } from './pdfx1a/types.js';
import type { FlattenPdfOptions } from './flatten-pdf.js';
import type { StampPdfx1aOptions } from './pdfx1a/stamp-pdfx1a.js';
import type { ValidatePdfx1aOptions } from './pdfx1a/validate-pdfx1a.js';
import type { Pdfx4Options } from './pdfx4/types.js';
import type { PagePostData } from './extract-post-data.js';
import type { FontEntry } from './types.js';

type FlattenCall = { inputPath: string; outputPath: string; options: FlattenPdfOptions };
type ValidateCall = { inputPath: string; options: ValidatePdfx1aOptions | undefined };

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  flattenCalls: [] as FlattenCall[],
  stampCalls: [] as StampPdfx1aOptions[],
  validateCalls: [] as ValidateCall[],
  dedupCalls: 0,
  stampX4Calls: 0,
  validateX4Calls: 0,
  forceValidationFailure: null as null | string,
  forceFlattenThrow: null as null | string,
  forceStampThrow: null as null | string,
}));

vi.mock('./flatten-pdf.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./flatten-pdf.js')>();
  return {
    ...actual,
    flattenPdf: async (inputPath: string, outputPath: string, options: FlattenPdfOptions) => {
      mocks.order.push('flatten');
      mocks.flattenCalls.push({ inputPath, outputPath, options });
      if (mocks.forceFlattenThrow !== null) throw new Error(mocks.forceFlattenThrow);
      await writeFile(outputPath, '%PDF-1.4\nflattened\n');
    },
  };
});

vi.mock('./pdfx1a/stamp-pdfx1a.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pdfx1a/stamp-pdfx1a.js')>();
  return {
    ...actual,
    stampPdfx1a: async (options: StampPdfx1aOptions) => {
      mocks.order.push('stamp');
      mocks.stampCalls.push(options);
      if (mocks.forceStampThrow !== null) throw new Error(mocks.forceStampThrow);
      await writeFile(options.outputPath, '%PDF-1.3\nstamped\n');
    },
  };
});

vi.mock('./pdfx1a/validate-pdfx1a.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pdfx1a/validate-pdfx1a.js')>();
  return {
    ...actual,
    validatePdfx1a: async (inputPath: string, options: ValidatePdfx1aOptions | undefined) => {
      mocks.order.push('validate');
      mocks.validateCalls.push({ inputPath, options });
      if (mocks.forceValidationFailure !== null) {
        return {
          passed: false,
          violations: [{ ruleId: 'R-TEST-FAIL', message: mocks.forceValidationFailure }],
        };
      }
      return { passed: true, violations: [] };
    },
  };
});

vi.mock('./pdfx4/deduplicate-icc-streams.js', () => ({
  deduplicateIccStreams: async () => {
    mocks.dedupCalls++;
    throw new Error('deduplicateIccStreams must not be called in PDF/X-1a mode');
  },
}));

vi.mock('./pdfx4/stamp-pdfx4.js', () => ({
  assertValidPdfx4OutputIntent: () => undefined,
  stampPdfx4: async () => {
    mocks.stampX4Calls++;
    throw new Error('stampPdfx4 must not be called in PDF/X-1a mode');
  },
}));

vi.mock('./pdfx4/validate-pdfx4.js', () => ({
  formatPdfx4Violations: () => 'unused',
  validatePdfx4: async () => {
    mocks.validateX4Calls++;
    throw new Error('validatePdfx4 must not be called in PDF/X-1a mode');
  },
}));

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');
const FONT_PATH = resolve(__dirname, '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf');
const FONT_ENTRY: FontEntry = {
  family: 'Myoungjo',
  base64Data: readFileSync(FONT_PATH).toString('base64'),
};

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

beforeEach(() => {
  mocks.order = [];
  mocks.flattenCalls = [];
  mocks.stampCalls = [];
  mocks.validateCalls = [];
  mocks.dedupCalls = 0;
  mocks.stampX4Calls = 0;
  mocks.validateX4Calls = 0;
  mocks.forceValidationFailure = null;
  mocks.forceFlattenThrow = null;
  mocks.forceStampThrow = null;
});

const makeOutputDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  outputDirs.push(dir);
  return dir;
};

const makeIntent = async () => loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

const makePdfx1a = async (overrides: Partial<Pdfx1aOptions> = {}): Promise<Pdfx1aOptions> => ({
  outputIntent: await makeIntent(),
  documentTitle: 'x1a-title',
  documentKey: 'x1a@1',
  flatten: { dpi: 300, quality: 100 },
  ...overrides,
});

const emptyPage = () => (async function* () {
  yield { widthMm: 210, heightMm: 297, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData: [] };
})();

describe('renderPdf — PDF/X-1a 모드', () => {
  it('flatten → stamp → validate가 정확히 한 번씩 순서대로 호출되고 인자가 올바르다', async () => {
    const intent = await makeIntent();
    const pdfx1a: Pdfx1aOptions = {
      outputIntent: intent,
      documentTitle: 'x1a-title',
      documentKey: 'x1a@1',
      flatten: { dpi: 400, quality: 85 },
    };
    const outputDir = await makeOutputDir('render-pdfx1a-order-');

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    let result: Awaited<ReturnType<typeof renderPdf>>;
    try {
      result = await renderPdf({
        outputDir,
        fonts: [],
        realImages: new Map(),
        pdfx1a,
        pages: emptyPage(),
      });
    } finally {
      vi.useRealTimers();
    }

    expect(mocks.order).toEqual(['flatten', 'stamp', 'validate']);
    expect(mocks.flattenCalls).toHaveLength(1);
    expect(mocks.stampCalls).toHaveLength(1);
    expect(mocks.validateCalls).toHaveLength(1);
    expect(mocks.dedupCalls).toBe(0);
    expect(mocks.stampX4Calls).toBe(0);
    expect(mocks.validateX4Calls).toBe(0);

    const flatten = mocks.flattenCalls[0]!;
    expect(flatten.inputPath).toMatch(/step4-final-lib-[0-9a-f-]+\.pdf$/);
    expect(flatten.outputPath).toMatch(/step4-flat-[0-9a-f-]+\.pdf$/);
    expect(flatten.options.dpi).toBe(400);
    expect(flatten.options.quality).toBe(85);
    expect(flatten.options.iccProfile).toBeDefined();
    expect(Buffer.from(flatten.options.iccProfile as Uint8Array).equals(Buffer.from(intent.iccProfile))).toBe(true);
    expect(flatten.options.scrubTransparency).toBe(true);
    expect(flatten.options.timeoutMs).toBe(PDFX1A_FLATTEN_TIMEOUT_MS);

    const stamp = mocks.stampCalls[0]!;
    expect(stamp.inputPath).toBe(flatten.outputPath);
    expect(stamp.outputPath).toMatch(/step4-final-pdfx1a-[0-9a-f-]+\.pdf$/);
    // Defensive ICC copy: not the same object/buffer reference as caller input.
    expect(stamp.outputIntent !== intent).toBe(true);
    expect(stamp.outputIntent.iccProfile !== intent.iccProfile).toBe(true);
    expect(Buffer.from(stamp.outputIntent.iccProfile).equals(Buffer.from(intent.iccProfile))).toBe(true);
    expect(stamp.documentTitle).toBe('x1a-title');
    expect(stamp.producer).toBe('publix');
    expect(stamp.creator).toBe('publix-pdf-renderer');
    expect(stamp.stampedAt).toEqual(new Date('2026-01-01T00:00:00.000Z'));

    const validate = mocks.validateCalls[0]!;
    expect(validate.inputPath).toBe(stamp.outputPath);

    expect(result.pageCount).toBe(1);
    expect(result.finalPdfPath).toBe(stamp.outputPath);
  });

  it('X1A-F09: pdfx1a missingFontPolicy error는 미등록 글꼴에서 즉시 실패한다', async () => {
    const pdfx1a = await makePdfx1a({ missingFontPolicy: 'error' });
    const outputDir = await makeOutputDir('render-pdfx1a-missing-font-');
    const missingFontPage = async function* (): AsyncGenerator<PagePostData> {
      yield {
        widthMm: 100,
        heightMm: 50,
        bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
        postData: [{
          rect: { x: 0, y: 0, width: 100, height: 50 },
          data: { type: 'text-frame', id: 'tf-mf' },
          chars: [{
            char: 'A',
            fontFamily: 'NotEmbeddedFamily',
            fontSize: 4,
            fontWeight: 400,
            fontStyle: 'normal',
            widthRatio: 1,
            letterSpacing: 0,
            spaceRatio: 1,
            outline: 0,
            outlineColor: { c: 0, m: 0, y: 0, k: 255 },
            color: { c: 0, m: 0, y: 0, k: 255 },
            rect: { x: 10, y: 10, width: 4, height: 4 },
          }],
        }],
      };
    };
    await expect(renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx1a,
      pages: missingFontPage(),
    })).rejects.toThrow('Pdfx4: font family "NotEmbeddedFamily" is not embedded');
    expect(await readdir(outputDir)).toEqual([]);
  });

  it('검증 실패 시 형식화된 위반 메시지로 던지고 임시 파일이 남지 않는다', async () => {
    const pdfx1a = await makePdfx1a();
    const outputDir = await makeOutputDir('render-pdfx1a-validate-fail-');
    mocks.forceValidationFailure = 'forced validator rejection';
    await expect(renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a,
      pages: emptyPage(),
    })).rejects.toThrow('forced validator rejection');
    expect(await readdir(outputDir)).toEqual([]);
  });

  it('pdfx와 pdfx1a를 함께 지정하면 렌더 전에 오류를 던진다', async () => {
    const intent = await makeIntent();
    const pdfx: Pdfx4Options = { outputIntent: intent, documentTitle: 'x4-title' };
    const pdfx1a: Pdfx1aOptions = {
      outputIntent: intent,
      documentTitle: 'x1a-title',
      flatten: { dpi: 300, quality: 100 },
    };
    const outputDir = await makeOutputDir('render-pdfx1a-both-');
    await expect(renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx,
      pdfx1a,
      pages: emptyPage(),
    })).rejects.toThrow('Pdfx1a: pdfx and pdfx1a must not be combined');
    expect(mocks.flattenCalls).toHaveLength(0);
    expect(mocks.stampCalls).toHaveLength(0);
    expect(mocks.validateCalls).toHaveLength(0);
  });

  it('범위를 벗어난 flatten.dpi/quality는 렌더 전에 오류를 던진다', async () => {
    const outputDir = await makeOutputDir('render-pdfx1a-range-');
    await expect(renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: await makePdfx1a({ flatten: { dpi: 71, quality: 100 } }),
      pages: emptyPage(),
    })).rejects.toThrow('Pdfx1a: flatten.dpi must be an integer in 72..2400: 71');

    await expect(renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: await makePdfx1a({ flatten: { dpi: 300, quality: 101 } }),
      pages: emptyPage(),
    })).rejects.toThrow('Pdfx1a: flatten.quality must be an integer in 0..100: 101');

    await expect(renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: await makePdfx1a({ flatten: { dpi: 2401, quality: 100 } }),
      pages: emptyPage(),
    })).rejects.toThrow('Pdfx1a: flatten.dpi must be an integer in 72..2400: 2401');

    await expect(renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: await makePdfx1a({ flatten: { dpi: 300.5, quality: 100 } }),
      pages: emptyPage(),
    })).rejects.toThrow('Pdfx1a: flatten.dpi must be an integer in 72..2400: 300.5');

    expect(mocks.flattenCalls).toHaveLength(0);
    expect(mocks.stampCalls).toHaveLength(0);
    expect(mocks.validateCalls).toHaveLength(0);
  });

  it('빈 documentTitle과 0페이지 문서는 Pdfx1a 접두사로 거부한다', async () => {
    const outputDir = await makeOutputDir('render-pdfx1a-title-');
    await expect(renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: await makePdfx1a({ documentTitle: '   ' }),
      pages: emptyPage(),
    })).rejects.toThrow('Pdfx1a: documentTitle must not be empty');

    await expect(renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: await makePdfx1a(),
      pages: (async function* () { /* 0 pages */ })(),
    })).rejects.toThrow('Pdfx1a: cannot render an empty 0-page document');
  });

  it('spotColorPolicy와 qpdfCheck를 validatePdfx1a로 전달한다', async () => {
    const outputDir = await makeOutputDir('render-pdfx1a-fwd-');
    await renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: await makePdfx1a({ spotColorPolicy: 'preserve', qpdfCheck: true }),
      pages: emptyPage(),
    });
    expect(mocks.validateCalls[0]?.options).toEqual({
      spotColorPolicy: 'preserve',
      qpdfCheck: true,
    });
  });

  it('clipBleedPt 우선순위(옵션 > PDFX1A_FLATTEN_CLIP_BLEED_PT > 생략)와 범위 검증이 동작한다', async () => {
    const prevEnv = process.env.PDFX1A_FLATTEN_CLIP_BLEED_PT;
    try {
      delete process.env.PDFX1A_FLATTEN_CLIP_BLEED_PT;
      const d1 = await makeOutputDir('render-pdfx1a-bleed1-');
      await renderPdf({ outputDir: d1, fonts: [], realImages: new Map(), pdfx1a: await makePdfx1a(), pages: emptyPage() });
      expect(mocks.flattenCalls[0]?.options.clipBleedPt).toBeUndefined();

      process.env.PDFX1A_FLATTEN_CLIP_BLEED_PT = '1.25';
      const d2 = await makeOutputDir('render-pdfx1a-bleed2-');
      await renderPdf({ outputDir: d2, fonts: [], realImages: new Map(), pdfx1a: await makePdfx1a(), pages: emptyPage() });
      expect(mocks.flattenCalls[1]?.options.clipBleedPt).toBe(1.25);

      const d3 = await makeOutputDir('render-pdfx1a-bleed3-');
      await renderPdf({
        outputDir: d3,
        fonts: [],
        realImages: new Map(),
        pdfx1a: await makePdfx1a({ flatten: { dpi: 300, quality: 100, clipBleedPt: 0.25 } }),
        pages: emptyPage(),
      });
      expect(mocks.flattenCalls[2]?.options.clipBleedPt).toBe(0.25);

      process.env.PDFX1A_FLATTEN_CLIP_BLEED_PT = '9';
      await expect(renderPdf({
        outputDir: d3,
        fonts: [],
        realImages: new Map(),
        pdfx1a: await makePdfx1a(),
        pages: emptyPage(),
      })).rejects.toThrow(/PDFX1A_FLATTEN_CLIP_BLEED_PT/);

      process.env.PDFX1A_FLATTEN_CLIP_BLEED_PT = 'abc';
      await expect(renderPdf({
        outputDir: d3,
        fonts: [],
        realImages: new Map(),
        pdfx1a: await makePdfx1a(),
        pages: emptyPage(),
      })).rejects.toThrow(/PDFX1A_FLATTEN_CLIP_BLEED_PT/);
    } finally {
      if (prevEnv === undefined) delete process.env.PDFX1A_FLATTEN_CLIP_BLEED_PT;
      else process.env.PDFX1A_FLATTEN_CLIP_BLEED_PT = prevEnv;
    }
  });

  it('flattenPdf/stampPdfx1a 예외 시 임시 파일을 정리한다', async () => {
    const flatDir = await makeOutputDir('render-pdfx1a-flat-err-');
    mocks.forceFlattenThrow = 'flatten boom';
    await expect(renderPdf({
      outputDir: flatDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: await makePdfx1a(),
      pages: emptyPage(),
    })).rejects.toThrow('flatten boom');
    expect(await readdir(flatDir)).toEqual([]);

    const stampDir = await makeOutputDir('render-pdfx1a-stamp-err-');
    mocks.forceFlattenThrow = null;
    mocks.forceStampThrow = 'stamp boom';
    await expect(renderPdf({
      outputDir: stampDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: await makePdfx1a(),
      pages: emptyPage(),
    })).rejects.toThrow('stamp boom');
    expect(await readdir(stampDir)).toEqual([]);
  });

  it('유효 경계값(dpi: 72/2400, quality: 0/100)을 허용하고 잘못된 quality(-1, 100.5, NaN)를 거부한다', async () => {
    const outputDir = await makeOutputDir('render-pdfx1a-bounds-');
    for (const flatten of [
      { dpi: 72, quality: 0 },
      { dpi: 2400, quality: 100 },
    ]) {
      const subDir = await makeOutputDir('render-pdfx1a-ok-bound-');
      await expect(renderPdf({
        outputDir: subDir,
        fonts: [],
        realImages: new Map(),
        pdfx1a: await makePdfx1a({ flatten }),
        pages: emptyPage(),
      })).resolves.toMatchObject({ pageCount: 1 });
    }
    for (const quality of [-1, 100.5, Number.NaN]) {
      await expect(renderPdf({
        outputDir,
        fonts: [],
        realImages: new Map(),
        pdfx1a: await makePdfx1a({ flatten: { dpi: 300, quality } }),
        pages: emptyPage(),
      })).rejects.toThrow('Pdfx1a: flatten.quality must be an integer in 0..100');
    }
  });

  it('호출자가 ICC 버퍼를 변조해도 flatten/stamp에는 방어 복사본이 전달된다', async () => {
    const intent = await makeIntent();
    const originalCopy = Uint8Array.from(intent.iccProfile);
    const mutableIntent = { ...intent, iccProfile: Uint8Array.from(intent.iccProfile) };
    const outputDir = await makeOutputDir('render-pdfx1a-icc-copy-');

    const origFlatten = mocks.flattenCalls;
    await renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: {
        outputIntent: mutableIntent,
        documentTitle: 'icc-copy',
        flatten: { dpi: 150, quality: 100 },
      },
      pages: (async function* () {
        mutableIntent.iccProfile.fill(0);
        yield { widthMm: 210, heightMm: 297, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData: [] };
      })(),
    });
    expect(Buffer.from(origFlatten[0]?.options.iccProfile ?? []).equals(Buffer.from(originalCopy))).toBe(true);
    expect(Buffer.from(mocks.stampCalls[0]?.outputIntent.iccProfile ?? []).equals(Buffer.from(originalCopy))).toBe(true);
  });
});
