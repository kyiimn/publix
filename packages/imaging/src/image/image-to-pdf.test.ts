import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getIccProfileId, hasIccTag, inspectIccProfile } from '../color/icc-profile.js';
import { getStandardSrgbIccProfile } from '../icc/srgb-profile.js';
import { resetGsVersionCache } from '../lib/gs-runtime.js';

const mocks = vi.hoisted(() => ({
  calls: [] as Array<{ command: string; args: string[]; options?: unknown }>,
  versionCalls: [] as Array<{ command: string; args: string[]; options?: unknown }>,
  warnCalls: [] as unknown[][],
  gsVersionOutput: '10.08.1\n',
  impl: async (
    _command: string,
    _args: string[],
    _options?: unknown,
  ): Promise<{ stdout: string; stderr: string }> => ({ stdout: '', stderr: '' }),
}));

vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    createLogger: () => ({
      debug: vi.fn(),
      log: vi.fn(),
      warn: vi.fn((...args: unknown[]) => {
        mocks.warnCalls.push(args);
      }),
      error: vi.fn(),
    }),
  };
});

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const execFile = (
    _command: string,
    _args: string[],
    _optionsOrCallback: unknown,
    _maybeCallback?: unknown,
  ): void => {
    throw new Error('callback form not expected in tests');
  };
  (execFile as unknown as Record<symbol, unknown>)[promisify.custom] = async (
    command: string,
    args: string[],
    options?: unknown,
  ): Promise<{ stdout: string; stderr: string }> => {
    if (args.length === 1 && args[0] === '--version') {
      mocks.versionCalls.push({ command, args, options });
      return { stdout: mocks.gsVersionOutput, stderr: '' };
    }
    mocks.calls.push({ command, args, options });
    return mocks.impl(command, args, options);
  };
  const exec = (): void => {
    throw new Error('shell exec not expected in tests');
  };
  const execCustom = async (): Promise<{ stdout: string; stderr: string }> => ({ stdout: '', stderr: '' });
  (exec as unknown as Record<symbol, unknown>)[promisify.custom] = execCustom;
  return { exec, execFile };
});

const {
  convertImageToPdf,
  convertArtworkToProbePdf,
  buildGhostscriptPdfx4Args,
  buildGhostscriptProbeArgs,
  buildRasterPdfx4Steps,
} = await import('./image-to-pdf.js');

const __dirname = dirname(fileURLToPath(import.meta.url));
const iccPath = (name: string): string =>
  resolve(__dirname, '../../../../apps/cts/pdf-gen/icc', name);
const ICC_BYTES = new Uint8Array(readFileSync(iccPath('ISOcoated_v2_eci.icc')));
const INPUT_ICC_BYTES = new Uint8Array(readFileSync(iccPath('JapanColor2001Coated.icc')));
const GRAY_ICC_BYTES = new Uint8Array(readFileSync(iccPath('WAN-IFRAnewspaper26v5_gr.icc')));
const OUTPUT_INTENT_ID = getIccProfileId(ICC_BYTES);
const INPUT_ICC_ID = getIccProfileId(INPUT_ICC_BYTES);

let testOutDir: string;

beforeAll(async () => {
  testOutDir = await mkdtemp(join(tmpdir(), 'image-to-pdf-suite-'));
});

afterAll(async () => {
  await rm(testOutDir, { recursive: true, force: true });
});

const writeMockOutput = async (command: string, args: string[], bytes: string | Uint8Array = 'PDF'): Promise<void> => {
  if (command === 'gs') {
    const outArg = args.find((a) => a.startsWith('-sOutputFile='));
    if (outArg !== undefined) await writeFile(outArg.slice('-sOutputFile='.length), bytes);
    return;
  }
  if (command === 'magick' && args[0] !== 'identify') {
    const outArg = args[args.length - 1];
    if (outArg !== undefined) await writeFile(outArg, bytes);
  }
};

beforeEach(() => {
  resetGsVersionCache();
  mocks.gsVersionOutput = '10.08.1\n';
  mocks.calls.length = 0;
  mocks.versionCalls.length = 0;
  mocks.warnCalls.length = 0;
  mocks.impl = async (command, args) => {
    await writeMockOutput(command, args);
    return { stdout: '', stderr: '' };
  };
});

describe('image-to-pdf — Ghostscript probe/PDF-X-4 인자와 임시 ICC', () => {
  it('probe 인자에 -dSAFER·LeaveColorUnchanged가 있고 PreserveSeparation=false가 없다', () => {
    const args = buildGhostscriptProbeArgs({ inputPath: '/in.eps', outputPath: '/probe.pdf' });
    expect(args).toContain('-dSAFER');
    expect(args).toContain('-sColorConversionStrategy=LeaveColorUnchanged');
    expect(args).not.toContain('-dPreserveSeparation=false');
    expect(args).toContain('-dWriteObjStms=false');
    expect(args).toContain('-dWriteXRefStm=false');
  });

  it('probe 변환 실패 시 부분 출력 파일을 정리한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'probe-cleanup-'));
    try {
      const probePath = join(dir, 'partial-probe.pdf');
      mocks.impl = async () => {
        await writeFile(probePath, 'partial-probe-bytes');
        throw new Error('gs probe failed');
      };
      await expect(convertArtworkToProbePdf('/in.eps', probePath)).rejects.toThrow('gs probe failed');
      expect(existsSync(probePath)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('probe 변환은 execFile gs와 timeout/maxBuffer 옵션으로 실행한다', async () => {
    const probePath = join(testOutDir, 'probe.pdf');
    await convertArtworkToProbePdf('/in.eps', probePath);
    expect(mocks.calls[0]?.command).toBe('gs');
    expect(mocks.calls[0]?.args).toContain('-sColorConversionStrategy=LeaveColorUnchanged');
    expect(mocks.calls[0]?.options).toEqual(expect.objectContaining({
      timeout: expect.any(Number),
      maxBuffer: expect.any(Number),
    }));
  });

  it('gs/magick이 0으로 종료해도 출력 파일이 없거나 0바이트면 실패하고 정리한다', async () => {
    const missingProbe = join(testOutDir, 'missing-probe.pdf');
    mocks.impl = async () => ({ stdout: '', stderr: '' });
    await expect(convertArtworkToProbePdf('/in.eps', missingProbe)).rejects.toThrow(/missing or empty/);

    const emptyOut = join(testOutDir, 'empty-out.pdf');
    mocks.impl = async (command, args) => {
      await writeMockOutput(command, args, '');
      return { stdout: '', stderr: '' };
    };
    await expect(convertImageToPdf('/in.eps', emptyOut, 300)).rejects.toThrow(/missing or empty/);
    expect(existsSync(emptyOut)).toBe(false);

    await expect(convertImageToPdf('/in.tif', emptyOut, 300)).rejects.toThrow(/missing or empty/);
    expect(existsSync(emptyOut)).toBe(false);
  });

  it('PDF/X-4 Ghostscript 인자: 필수 정규화 플래그·NeverEmbed -c/-f 순서·특별색 정책', async () => {
    const args = buildGhostscriptPdfx4Args({
      inputPath: '/in.eps', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc',
    });
    expect(args).toContain('-dSAFER');
    expect(args).toContain('--permit-file-read=/tmp/out.icc');
    expect(args).toContain('-sOutputICCProfile=/tmp/out.icc');
    expect(args).toContain('-sDefaultCMYKProfile=/tmp/out.icc');
    expect(args).toContain('-sColorConversionStrategy=CMYK');
    expect(args).toContain('-dProcessColorModel=/DeviceCMYK');
    expect(args).toContain('-dEmbedAllFonts=true');
    expect(args).toContain('-dDownsampleColorImages=false');
    expect(args).toContain('-dDownsampleGrayImages=false');
    expect(args).toContain('-dDownsampleMonoImages=false');
    expect(args).toContain('-dPassThroughJPEGImages=false');
    expect(args).toContain('-dPassThroughJPXImages=false');
    expect(args).toContain('-dPreserveHalftoneInfo=false');
    expect(args).toContain('-dTransferFunctionInfo=/Remove');
    expect(args).toContain('-dPreserveOPIComments=false');
    expect(args).toContain('-dPreserveSeparation=false');
    expect(args).toContain('-dPreserveDeviceN=false');
    const cIndex = args.indexOf('-c');
    const fIndex = args.indexOf('-f');
    expect(cIndex).toBeGreaterThan(-1);
    expect(fIndex).toBeGreaterThan(cIndex);
    expect(args[cIndex + 1]).toBe('<</NeverEmbed [ ]>> setdistillerparams');
    expect(args[fIndex + 1]).toBe('/in.eps');

    const preserve = buildGhostscriptPdfx4Args({
      inputPath: '/in.eps', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc', spotColorPolicy: 'preserve',
    });
    expect(preserve).toContain('-dSAFER');
    expect(preserve).toContain('-dPreserveSeparation=true');
    expect(preserve).toContain('-dPreserveDeviceN=true');
    expect(preserve).not.toContain('-dFirstPage=1');
    expect(preserve).toContain('-dEPSCrop');

    const preserveJpx = buildGhostscriptPdfx4Args({
      inputPath: '/in.pdf', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc', jpxPolicy: 'preserve',
    });
    expect(preserveJpx).toContain('-dPassThroughJPXImages=true');
    expect(buildGhostscriptPdfx4Args({
      inputPath: '/in.pdf', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc', jpxPolicy: 'reencode',
    })).toContain('-dPassThroughJPXImages=false');

    const pdfx1aPreserveJpx = buildGhostscriptPdfx4Args({
      inputPath: '/in.pdf', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc',
      profile: 'pdfx1a', jpxPolicy: 'preserve',
    });
    expect(pdfx1aPreserveJpx).toContain('-dCompatibilityLevel=1.3');
    expect(pdfx1aPreserveJpx).not.toContain('-dCompatibilityLevel=1.6');
    expect(pdfx1aPreserveJpx).toContain('-dPassThroughJPXImages=false');

    expect(() => buildGhostscriptPdfx4Args({
      inputPath: '/in.pdf', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc',
      profile: 'pdfx1a', targetColorSpace: 'RGB',
    })).toThrow(/PDF\/X-1a forbids DeviceRGB/);

    const grayArgs = buildGhostscriptPdfx4Args({
      inputPath: '/in.pdf', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc', targetColorSpace: 'Gray',
    });
    expect(grayArgs).toContain('-sColorConversionStrategy=Gray');
    expect(grayArgs).toContain('-sProcessColorModel=DeviceGray');
    expect(grayArgs).toContain('-sDefaultGrayProfile=/tmp/out.icc');
    expect(grayArgs).not.toContain('-dProcessColorModel=/DeviceCMYK');
    const rgbArgs = buildGhostscriptPdfx4Args({
      inputPath: '/in.pdf', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc', targetColorSpace: 'RGB',
    });
    expect(rgbArgs).toContain('-sColorConversionStrategy=RGB');
    expect(rgbArgs).toContain('-sProcessColorModel=DeviceRGB');
    expect(rgbArgs).toContain('-sDefaultRGBProfile=/tmp/out.icc');
    expect(rgbArgs).not.toContain('-dProcessColorModel=/DeviceCMYK');

    const graySteps = buildRasterPdfx4Steps({
      inputPath: '/in.tif', outputPath: '/out.pdf', dpi: 300, stripIcc: true, targetColorSpace: 'Gray',
    });
    expect(graySteps[0]).toEqual(expect.arrayContaining(['-colorspace', 'Gray']));
    const rgbSteps = buildRasterPdfx4Steps({
      inputPath: '/in.tif', outputPath: '/out.pdf', dpi: 300, stripIcc: true, targetColorSpace: 'RGB',
    });
    expect(rgbSteps[0]).toEqual(expect.arrayContaining(['-colorspace', 'sRGB']));
    const rgbConvert = buildRasterPdfx4Steps({
      inputPath: '/in.tif',
      outputPath: '/out.pdf',
      dpi: 300,
      stripIcc: false,
      colorConvert: { inputIccPath: '/in.icc', outputIccPath: '/out.icc' },
      targetColorSpace: 'RGB',
    });
    expect(rgbConvert[0]).toEqual(expect.arrayContaining(['-profile', '/out.icc', '+profile', 'icc,icm,xmp']));
    expect(rgbConvert[0]).not.toContain('-colorspace');

    const pdfInput = buildGhostscriptPdfx4Args({
      inputPath: '/in.PDF', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc',
    });
    expect(pdfInput).toContain('-dFirstPage=1');
    expect(pdfInput).toContain('-dLastPage=1');
    expect(pdfInput).not.toContain('-dEPSCrop');

    expect(() => buildGhostscriptPdfx4Args({
      inputPath: '/in.eps', outputPath: '/out.pdf', outputIccPath: '/tmp/a,b.icc',
    })).toThrow('delimiter');
    expect(() => buildGhostscriptPdfx4Args({
      inputPath: '/in.eps', outputPath: '/out.pdf', outputIccPath: '/tmp/a;b.icc',
    })).toThrow('delimiter');
    for (const badIcc of ['/tmp/a\0b.icc', '/tmp/a\rb.icc', '/tmp/a\nb.icc']) {
      expect(() => buildGhostscriptPdfx4Args({
        inputPath: '/in.eps', outputPath: '/out.pdf', outputIccPath: badIcc,
      })).toThrow('control characters');
    }
    const relIccArgs = buildGhostscriptPdfx4Args({
      inputPath: '/in.eps', outputPath: '/out.pdf', outputIccPath: 'relative.icc',
    });
    expect(relIccArgs.find((a) => a.startsWith('--permit-file-read='))).toMatch(/^--permit-file-read=\/.*relative\.icc$/);
    expect(() => buildGhostscriptPdfx4Args({
      inputPath: '-', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc',
    })).toThrow('stdin');
    expect(() => buildGhostscriptProbeArgs({
      inputPath: '-', outputPath: '/probe.pdf',
    })).toThrow('stdin');

    // Leading `-`/`@` paths are resolved to absolute paths so GS never parses them as flags/response files.
    const dashProbe = buildGhostscriptProbeArgs({ inputPath: '-flag.eps', outputPath: '@out.pdf' });
    expect(dashProbe[dashProbe.length - 1]).toMatch(/^\/.*-flag\.eps$/);
    expect(dashProbe.find((a) => a.startsWith('-sOutputFile='))).toMatch(/^-sOutputFile=\/.*@out\.pdf$/);

    const dashX4 = buildGhostscriptPdfx4Args({
      inputPath: '@file.eps', outputPath: '-out.pdf', outputIccPath: '/tmp/out.icc',
    });
    expect(dashX4[dashX4.length - 1]).toMatch(/^\/.*@file\.eps$/);
    expect(dashX4.find((a) => a.startsWith('-sOutputFile='))).toMatch(/^-sOutputFile=\/.*-out\.pdf$/);

    // Output paths with `%`, `\r`, `\n`, or `\0` are rejected for GS probe, X-4, and non-X4 paths.
    for (const badOut of ['/tmp/out-%d.pdf', '/tmp/out\n.pdf', '/tmp/out\r.pdf', '/tmp/out\0.pdf']) {
      expect(() => buildGhostscriptProbeArgs({ inputPath: '/in.eps', outputPath: badOut })).toThrow('Unsafe Ghostscript output path');
      expect(() => buildGhostscriptPdfx4Args({
        inputPath: '/in.eps', outputPath: badOut, outputIccPath: '/tmp/out.icc',
      })).toThrow('Unsafe Ghostscript output path');
    }
    await expect(convertImageToPdf('/in.eps', '/tmp/out-%d.pdf', 300)).rejects.toThrow('Unsafe Ghostscript output path');
  });

  it('profile=pdfx1a도 선택된 OutputIntent 색변환을 위해 -sOutputICCProfile과 -sDefaultCMYKProfile을 모두 전달하고 -dOverrideICC는 쓰지 않는다', () => {
    const base = {
      inputPath: '/in.eps', outputPath: '/out.pdf', outputIccPath: '/tmp/out.icc',
    };
    const x4 = buildGhostscriptPdfx4Args({ ...base });
    const x4Explicit = buildGhostscriptPdfx4Args({ ...base, profile: 'pdfx4' });
    const x1a = buildGhostscriptPdfx4Args({ ...base, profile: 'pdfx1a' });

    expect(x4Explicit).toEqual(x4);
    expect(x1a).toEqual(x4.map((arg) => arg === '-dCompatibilityLevel=1.6' ? '-dCompatibilityLevel=1.3' : arg));
    expect(x1a).toContain('-sOutputICCProfile=/tmp/out.icc');
    expect(x1a).toContain('-sDefaultCMYKProfile=/tmp/out.icc');
    expect(x1a).toContain('--permit-file-read=/tmp/out.icc');
    expect(x1a).toContain('-sColorConversionStrategy=CMYK');
    expect(x1a).not.toContain('-dOverrideICC=true');
    expect(x1a).not.toContain('-dOverrideICC');

    expect(x1a).toContain('-dEmbedAllFonts=true');
    expect(x1a).toContain('-dPreserveOverprintSettings=true');
    expect(x1a).toContain('-dPreserveHalftoneInfo=false');
    expect(x1a).toContain('-dTransferFunctionInfo=/Remove');
    expect(x1a).toContain('-dPreserveOPIComments=false');
    expect(x1a).toContain('-dWriteObjStms=false');
    expect(x1a).toContain('-dWriteXRefStm=false');
  });

  it('buildRasterPdfx4Steps: 색관리 변환은 Relative 의도 + BPC를 명시하고 단일 -profile + +profile icc,icm,xmp를 쓰며 % 출력 경로를 거부한다', () => {
    const steps = buildRasterPdfx4Steps({
      inputPath: '/in.tif',
      outputPath: '/out.pdf',
      dpi: 300,
      stripIcc: false,
      colorConvert: { outputIccPath: '/tmp/out.icc' },
    });
    expect(steps[0]).toContain('-intent');
    expect(steps[0]).toContain('Relative');
    expect(steps[0]).toContain('-black-point-compensation');
    expect(steps[0]?.indexOf('-intent')).toBeLessThan(steps[0]?.indexOf('-profile') ?? -1);
    expect(steps[0]?.filter((token) => token === '-profile')).toHaveLength(1);
    expect(steps[0]).toContain('+profile');
    expect(steps[0]).toContain('icc,icm,xmp');
    expect(() => buildRasterPdfx4Steps({
      inputPath: '/in.tif',
      outputPath: '/tmp/out-%d.pdf',
      dpi: 300,
      stripIcc: false,
    })).toThrow('%');
  });

  it('normalizeMagickPath: 상대경로 및 leading - / @ 경로를 절대경로로 정규화한다', () => {
    const dashSteps = buildRasterPdfx4Steps({
      inputPath: '-weird.tif',
      outputPath: '@out.pdf',
      dpi: 300,
      stripIcc: false,
    });
    const inArg = dashSteps[0]?.[3] ?? '';
    const outArg = dashSteps[0]?.[dashSteps[0].length - 1] ?? '';
    expect(inArg).toMatch(/^\/.*-weird\.tif\[0\]$/);
    expect(outArg).toMatch(/^\/.*@out\.pdf$/);
  });

  it('유효하지 않은 originalDpi, 잘못된 OutputIntent ICC, Profile ID 불일치를 거부한다', async () => {
    for (const badDpi of [0, -72, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(convertImageToPdf('/in.eps', '/out.pdf', badDpi)).rejects.toThrow('Invalid originalDpi');
    }
    await expect(convertImageToPdf('/in.eps', '/out.pdf', 300, {
      pdfx4: { outputIntentProfileId: getIccProfileId(GRAY_ICC_BYTES), outputIntentIccProfile: GRAY_ICC_BYTES },
    })).rejects.toThrow('Invalid PDF/X-4 OutputIntent ICC profile');
    await expect(convertImageToPdf('/in.eps', '/out.pdf', 300, {
      pdfx4: { outputIntentProfileId: '00000000000000000000000000000000', outputIntentIccProfile: ICC_BYTES },
    })).rejects.toThrow('Profile ID mismatch');
  });

  it('비-X4 .eps/.pdf는 -f 가 inputPath 앞에 붙고 비-X4 .tif는 magick을 호출한다', async () => {
    const outPath = join(testOutDir, 'nonx4-out.pdf');
    for (const ext of ['.eps', '.pdf']) {
      mocks.calls.length = 0;
      await convertImageToPdf(`/in${ext}`, outPath, 300);
      const args = mocks.calls[0]?.args ?? [];
      expect(mocks.calls[0]?.command).toBe('gs');
      expect(args[args.length - 2]).toBe('-f');
      expect(args[args.length - 1]).toBe(`/in${ext}`);
      if (ext === '.pdf') {
        expect(args).toContain('-dFirstPage=1');
        expect(args).toContain('-dLastPage=1');
      } else {
        expect(args).not.toContain('-dFirstPage=1');
      }
    }

    mocks.calls.length = 0;
    await convertImageToPdf('/in.tif', outPath, 300);
    expect(mocks.calls[0]?.command).toBe('magick');
    expect(mocks.calls[0]?.args).toContain('CMYK');
  });

  it('비-X4 .tif 실패 시 부분 출력 파일을 정리한다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tif-cleanup-'));
    try {
      const outPath = join(dir, 'partial.pdf');
      mocks.impl = async () => {
        await writeFile(outPath, 'partial-tif-pdf');
        throw new Error('magick boom');
      };
      await expect(convertImageToPdf('/in.tif', outPath, 300)).rejects.toThrow('magick boom');
      expect(existsSync(outPath)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('PDF/X-4 .pdf 입력은 Ghostscript에 -dFirstPage=1 -dLastPage=1을 전달한다', async () => {
    const outPath = join(testOutDir, 'x4-pdf-out.pdf');
    await convertImageToPdf('/in.pdf', outPath, 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    });
    const args = mocks.calls[0]?.args ?? [];
    expect(mocks.calls[0]?.command).toBe('gs');
    expect(args).toContain('-dFirstPage=1');
    expect(args).toContain('-dLastPage=1');
  });

  it('임시 OutputIntent ICC 파일 바이트가 일치하고 성공·실패 시 정리되며 부분 출력도 삭제된다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'image-to-pdf-test-'));
    try {
      const outPath = join(dir, 'partial.pdf');
      let capturedIccPath = '';
      const captured: { bytes?: Buffer } = {};
      mocks.impl = async (command, args) => {
        if (command === 'gs') {
          const arg = args.find((a) => a.startsWith('-sOutputICCProfile='));
          capturedIccPath = arg?.slice('-sOutputICCProfile='.length) ?? '';
          captured.bytes = await readFile(capturedIccPath);
        }
        await writeMockOutput(command, args);
        return { stdout: '', stderr: '' };
      };
      await convertImageToPdf('/in.eps', outPath, 300, {
        pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
      });
      expect(capturedIccPath).not.toBe('');
      expect(captured.bytes?.equals(Buffer.from(ICC_BYTES))).toBe(true);
      expect(existsSync(capturedIccPath)).toBe(false);

      let failedIccPath = '';
      mocks.impl = async (_command, args) => {
        const arg = args.find((a) => a.startsWith('-sOutputICCProfile='));
        failedIccPath = arg?.slice('-sOutputICCProfile='.length) ?? '';
        await writeFile(outPath, 'partial-bytes');
        throw new Error('gs failed');
      };
      await expect(convertImageToPdf('/in.eps', outPath, 300, {
        pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
      })).rejects.toThrow('gs failed');
      expect(failedIccPath).not.toBe('');
      expect(existsSync(failedIccPath)).toBe(false);
      expect(existsSync(outPath)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('buildRasterPdfx4Steps', () => {
  it('colorConvert / stripIcc / unprofiled 3가지 명령을 올바르게 생성한다', () => {
    const cc = buildRasterPdfx4Steps({
      inputPath: '/in.tif',
      outputPath: '/out.pdf',
      dpi: 300,
      stripIcc: false,
      colorConvert: { outputIccPath: '/b.icc' },
    });
    expect(cc).toHaveLength(1);
    expect(cc[0]).toEqual(expect.arrayContaining(['-profile', '/b.icc', '+profile', 'icc,icm,xmp']));
    expect(cc[0]?.filter((token) => token === '-profile')).toHaveLength(1);

    const strip = buildRasterPdfx4Steps({ inputPath: '/in.tif', outputPath: '/out.pdf', dpi: 150, stripIcc: true });
    expect(strip[0]).toEqual(expect.arrayContaining(['-colorspace', 'CMYK', '+profile', 'icc,icm,xmp']));
    expect(strip[0]).not.toContain('-profile');

    const plain = buildRasterPdfx4Steps({ inputPath: '/in.tif', outputPath: '/out.pdf', dpi: 72, stripIcc: false });
    expect(plain[0]).toEqual(expect.arrayContaining(['-colorspace', 'CMYK', '+profile', 'xmp']));
    expect(plain[0]).not.toContain('icc,icm');
  });

  it('대괄호 문자가 포함된 경로를 거부한다', () => {
    expect(() => buildRasterPdfx4Steps({
      inputPath: '/in[0].tif',
      outputPath: '/out.pdf',
      dpi: 300,
      stripIcc: false,
    })).toThrow('bracket');
    expect(() => buildRasterPdfx4Steps({
      inputPath: '/in.tif',
      outputPath: '/out[1].pdf',
      dpi: 300,
      stripIcc: false,
    })).toThrow('bracket');
  });
});

describe('image-to-pdf — 래스터 ICC 판단·색관리 변환', () => {
  const isIccExtractArgs = (args: string[]): boolean =>
    args.length === 2 && (args[1]?.endsWith('.icc') ?? false);

  const setupIccMock = (inputIccBytes: Uint8Array | null, token = 'icc') => {
    mocks.impl = async (command, args) => {
      if (command === 'magick' && args[0] === 'identify') {
        return { stdout: inputIccBytes === null ? '' : token, stderr: '' };
      }
      if (command === 'magick' && inputIccBytes !== null && isIccExtractArgs(args)) {
        await writeFile(args[1] ?? '', inputIccBytes);
        return { stdout: '', stderr: '' };
      }
      await writeMockOutput(command, args);
      return { stdout: '', stderr: '' };
    };
  };

  it('Profile ID가 같으면(렌더링 의도만 달라도) +profile icc,icm,xmp만 있고 -profile 변환이 없다', async () => {
    const outPath = join(testOutDir, 'same-id-out.pdf');
    const sameIdBytes = new Uint8Array(INPUT_ICC_BYTES);
    new DataView(sameIdBytes.buffer).setUint32(64, 1, false);
    expect(getIccProfileId(sameIdBytes)).toBe(INPUT_ICC_ID);
    setupIccMock(sameIdBytes);
    await convertImageToPdf('/in.tif', outPath, 300, {
      pdfx4: { outputIntentProfileId: INPUT_ICC_ID, outputIntentIccProfile: INPUT_ICC_BYTES },
    });
    const convertCall = mocks.calls.find((c) => c.command === 'magick' && c.args.includes('-compress'));
    expect(convertCall?.args).toContain('-colorspace');
    expect(convertCall?.args).toContain('+profile');
    expect(convertCall?.args).toContain('icc,icm,xmp');
    expect(convertCall?.args).not.toContain('-profile');
  });

  it('.icm 프로필 토큰도 내장 ICC로 인식한다', async () => {
    const outPath = join(testOutDir, 'icm-out.pdf');
    setupIccMock(INPUT_ICC_BYTES, 'icm');
    await convertImageToPdf('/in.tif', outPath, 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    });
    const convertCall = mocks.calls.find((c) => c.command === 'magick' && c.args.includes('-profile'));
    expect(convertCall).toBeDefined();
  });

  it('Profile ID가 다르면 단일 -profile output +profile icc,icm,xmp 순서로 호출하고 실패 시에도 양쪽 임시 파일을 정리한다', async () => {
    const outPath = join(testOutDir, 'diff-id-out.pdf');
    setupIccMock(INPUT_ICC_BYTES);
    let inputIccPath = '';
    let outputIccPath = '';
    const captured: { bytes?: Buffer } = {};
    const baseImpl = mocks.impl;
    mocks.impl = async (command, args) => {
      if (command === 'magick' && isIccExtractArgs(args)) {
        inputIccPath = args[1] ?? '';
      }
      if (command === 'magick' && args.includes('-profile')) {
        const firstProfile = args.indexOf('-profile');
        outputIccPath = args[firstProfile + 1] ?? '';
        captured.bytes = await readFile(outputIccPath);
      }
      return baseImpl(command, args);
    };
    await convertImageToPdf('/in.tif', outPath, 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    });
    const convertCall = mocks.calls.find((c) => c.command === 'magick' && c.args.includes('-profile'));
    const args = convertCall?.args ?? [];
    const p1 = args.indexOf('-profile');
    const plus = args.indexOf('+profile');
    expect(p1).toBeGreaterThan(-1);
    expect(args.filter((token) => token === '-profile')).toHaveLength(1);
    expect(plus).toBeGreaterThan(p1);
    expect(args[plus + 1]).toBe('icc,icm,xmp');
    expect(captured.bytes?.equals(Buffer.from(ICC_BYTES))).toBe(true);
    expect(existsSync(inputIccPath)).toBe(false);
    expect(existsSync(outputIccPath)).toBe(false);

    // Failure during final magick color-convert step cleans both temp ICCs.
    let failIn = '';
    let failOut = '';
    mocks.impl = async (command, cArgs) => {
      if (command === 'magick' && isIccExtractArgs(cArgs)) {
        failIn = cArgs[1] ?? '';
      }
      if (command === 'magick' && cArgs.includes('-profile')) {
        const idx = cArgs.indexOf('-profile');
        failOut = cArgs[idx + 1] ?? '';
        throw new Error('magick convert failed');
      }
      return baseImpl(command, cArgs);
    };
    await expect(convertImageToPdf('/in.tif', outPath, 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    })).rejects.toThrow('magick convert failed');
    expect(failIn).not.toBe('');
    expect(failOut).not.toBe('');
    expect(existsSync(failIn)).toBe(false);
    expect(existsSync(failOut)).toBe(false);
  });

  it('magick identify / ICC 추출 실패를 R-ARTWORK-COLOR-UNDETERMINED 로 감싼다', async () => {
    mocks.impl = async (command, args) => {
      if (command === 'magick' && args[0] === 'identify') throw new Error('identify boom');
      return { stdout: '', stderr: '' };
    };
    await expect(convertImageToPdf('/in.tif', '/out.pdf', 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    })).rejects.toThrow(/\/in\.tif.*R-ARTWORK-COLOR-UNDETERMINED.*inspect/);

    mocks.impl = async (command, args) => {
      if (command === 'magick' && args[0] === 'identify') return { stdout: 'icc', stderr: '' };
      if (command === 'magick' && isIccExtractArgs(args)) throw new Error('extract boom');
      return { stdout: '', stderr: '' };
    };
    await expect(convertImageToPdf('/in.tif', '/out.pdf', 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    })).rejects.toThrow(/\/in\.tif.*R-ARTWORK-COLOR-UNDETERMINED.*extract/);
  });

  it('내장 ICC가 없으면 기존 -colorspace CMYK 경로를 쓴다', async () => {
    const outPath = join(testOutDir, 'no-icc-out.pdf');
    setupIccMock(null);
    await convertImageToPdf('/in.tif', outPath, 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    });
    const convertCall = mocks.calls.find((c) => c.command === 'magick' && c.args.includes('-compress'));
    expect(convertCall?.args).toContain('-colorspace');
    expect(convertCall?.args).toContain('CMYK');
    expect(convertCall?.args).toContain('+profile');
    expect(convertCall?.args).toContain('xmp');
    expect(convertCall?.args).not.toContain('icc,icm');
    expect(convertCall?.args).not.toContain('-profile');
  });

  it('PDF/X-4 래스터 inputIccPath에 %가 포함되면 magick 실행 전에 거부한다', async () => {
    const prevTempDir = process.env['PUBLIX_TEMP_DIR'];
    process.env['PUBLIX_TEMP_DIR'] = join(tmpdir(), 'bad%temp');
    try {
      await expect(convertImageToPdf('/in.tif', '/out.pdf', 300, {
        pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
      })).rejects.toThrow('%');
      expect(mocks.calls).toHaveLength(0);
    } finally {
      if (prevTempDir === undefined) delete process.env['PUBLIX_TEMP_DIR'];
      else process.env['PUBLIX_TEMP_DIR'] = prevTempDir;
    }
  });

  it('유효하지 않은 ICC는 이미지 경로와 오류 코드를 포함해 실패하고 임시 파일을 정리한다', async () => {
    setupIccMock(new Uint8Array([1, 2, 3, 4]));
    let tempInputPath = '';
    const baseImpl = mocks.impl;
    mocks.impl = async (command, args) => {
      if (command === 'magick' && isIccExtractArgs(args)) tempInputPath = args[1] ?? '';
      return baseImpl(command, args);
    };
    await expect(convertImageToPdf('/in.tif', '/out.pdf', 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    })).rejects.toThrow(/\/in\.tif.*R-ARTWORK-COLOR-UNDETERMINED/);
    expect(existsSync(tempInputPath)).toBe(false);
  });
});

describe('PR-01: standard sRGB ICC profile & assumeSrgbForUntaggedRgb', () => {
  it('getStandardSrgbIccProfile()은 inspectIccProfile을 통과하는 mntr/RGB v2.1 프로파일을 반환한다', () => {
    const profile = getStandardSrgbIccProfile();
    const info = inspectIccProfile(profile);
    expect(info.deviceClass).toBe('mntr');
    expect(info.colorSpace).toBe('RGB ');
    expect(info.version).toBe('2.1.0');
    expect(info.isPdfx4CmykOutputProfile).toBe(false);
    for (const tag of ['desc', 'cprt', 'wtpt', 'rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC']) {
      expect(hasIccTag(profile, tag), tag).toBe(true);
    }
    expect(getStandardSrgbIccProfile().equals(profile)).toBe(true);
  });

  it('buildRasterPdfx4Steps: input/output colorConvert는 -profile input -intent Relative -black-point-compensation -profile output +profile icc,icm,xmp 순서를 사용한다', () => {
    const steps = buildRasterPdfx4Steps({
      inputPath: '/in.tif',
      outputPath: '/out.pdf',
      dpi: 300,
      stripIcc: false,
      colorConvert: { inputIccPath: '/in.icc', outputIccPath: '/out.icc' },
    });
    const args: readonly string[] = steps[0] ?? [];
    const firstProfile = args.indexOf('-profile');
    expect(firstProfile).toBeGreaterThan(-1);
    expect(args.slice(firstProfile, firstProfile + 9)).toEqual([
      '-profile',
      '/in.icc',
      '-intent',
      'Relative',
      '-black-point-compensation',
      '-profile',
      '/out.icc',
      '+profile',
      'icc,icm,xmp',
    ]);
    expect(args.filter((token) => token === '-profile')).toHaveLength(2);
  });

  it('untagged RGB + assumeSrgbForUntaggedRgb=true이면 표준 sRGB ICC를 할당해 OutputIntent CMYK로 변환하고 경고·임시 파일 정리를 수행한다', async () => {
    const outPath = join(testOutDir, 'assume-srgb-out.pdf');
    let inputIccPath = '';
    let outputIccPath = '';
    let inputIccBytes: Buffer | undefined;
    let outputIccBytes: Buffer | undefined;
    mocks.impl = async (command, args) => {
      if (command === 'magick' && args[0] === 'identify') {
        return { stdout: '\nsRGB', stderr: '' };
      }
      if (command === 'magick' && args.includes('-profile')) {
        const firstProfile = args.indexOf('-profile');
        inputIccPath = args[firstProfile + 1] ?? '';
        const secondProfile = args.indexOf('-profile', firstProfile + 1);
        outputIccPath = args[secondProfile + 1] ?? '';
        inputIccBytes = await readFile(inputIccPath);
        outputIccBytes = await readFile(outputIccPath);
      }
      await writeMockOutput(command, args);
      return { stdout: '', stderr: '' };
    };
    await convertImageToPdf('/in.tif', outPath, 300, {
      pdfx4: {
        outputIntentProfileId: OUTPUT_INTENT_ID,
        outputIntentIccProfile: ICC_BYTES,
        assumeSrgbForUntaggedRgb: true,
      },
    });
    const convertCall = mocks.calls.find((call) => call.command === 'magick' && call.args.includes('-profile'));
    const args = convertCall?.args ?? [];
    const firstProfile = args.indexOf('-profile');
    expect(args.slice(firstProfile, firstProfile + 9)).toEqual([
      '-profile',
      inputIccPath,
      '-intent',
      'Relative',
      '-black-point-compensation',
      '-profile',
      outputIccPath,
      '+profile',
      'icc,icm,xmp',
    ]);
    expect(inputIccPath).not.toBe('');
    expect(outputIccPath).not.toBe('');
    expect(inputIccPath).not.toBe(outputIccPath);
    expect(inputIccBytes?.equals(getStandardSrgbIccProfile())).toBe(true);
    expect(outputIccBytes?.equals(Buffer.from(ICC_BYTES))).toBe(true);
    expect(existsSync(inputIccPath)).toBe(false);
    expect(existsSync(outputIccPath)).toBe(false);
    const warning = mocks.warnCalls.find((call) =>
      (call[1] as Record<string, unknown> | undefined)?.code === 'R-ARTWORK-UNTAGGED-RGB'
    );
    expect(warning).toBeDefined();
    expect(String(warning?.[0])).toContain('assigning standard sRGB ICC profile');
    expect((warning?.[1] as Record<string, unknown>).assumeSrgbForUntaggedRgb).toBe(true);
  });

  it('untagged RGB + assumeSrgbForUntaggedRgb=false(기본값)이면 기존 -colorspace CMYK 폴백을 유지한다', async () => {
    const outPath = join(testOutDir, 'untagged-rgb-fallback.pdf');
    mocks.impl = async (command, args) => {
      if (command === 'magick' && args[0] === 'identify') {
        return { stdout: '\nsRGB', stderr: '' };
      }
      await writeMockOutput(command, args);
      return { stdout: '', stderr: '' };
    };
    await convertImageToPdf('/in.tif', outPath, 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    });
    const convertCall = mocks.calls.find((call) => call.command === 'magick' && call.args.includes('-compress'));
    expect(convertCall?.args).toContain('-colorspace');
    expect(convertCall?.args).toContain('CMYK');
    expect(convertCall?.args).toContain('+profile');
    expect(convertCall?.args).toContain('xmp');
    expect(convertCall?.args).not.toContain('icc,icm');
    expect(convertCall?.args).not.toContain('-profile');
    const warning = mocks.warnCalls.find((call) =>
      (call[1] as Record<string, unknown> | undefined)?.code === 'R-ARTWORK-UNTAGGED-RGB'
    );
    expect(warning).toBeDefined();
    expect(String(warning?.[0])).toContain('falling back to naive');
    expect((warning?.[1] as Record<string, unknown>).assumeSrgbForUntaggedRgb).toBe(false);
  });
});

describe('WP-10 ~ WP-13: raster alpha, legacy .ai/.ps, grayscale, EXIF, multi-frame, depth, custom sRGB', () => {
  it('WP-10: pdfx1a flattens alpha before colour conversion and pdfx4 preserves alpha', () => {
    const x1a = buildRasterPdfx4Steps({
      inputPath: '/in.tif',
      outputPath: '/out.pdf',
      dpi: 300,
      stripIcc: false,
      profile: 'pdfx1a',
    })[0];
    const args: readonly string[] = x1a ?? [];
    const autoIndex = args.indexOf('-auto-orient');
    const bgIndex = args.indexOf('-background');
    const csIndex = args.indexOf('-colorspace');
    expect(args[3]).toMatch(/\/in\.tif\[0\]$/);
    expect(autoIndex).toBe(4);
    expect(bgIndex).toBeGreaterThan(autoIndex);
    expect(args.slice(bgIndex, bgIndex + 6)).toEqual([
      '-background',
      'white',
      '-alpha',
      'remove',
      '-alpha',
      'off',
    ]);
    expect(bgIndex).toBeLessThan(csIndex);

    const x4: readonly string[] = buildRasterPdfx4Steps({
      inputPath: '/in.tif',
      outputPath: '/out.pdf',
      dpi: 300,
      stripIcc: false,
      profile: 'pdfx4',
    })[0] ?? [];
    expect(x4).not.toContain('-alpha');
    expect(x4).not.toContain('-background');
  });

  it('WP-11: routes .ps and legacy non-PDF .ai through Ghostscript and honors rejectLegacyAi', async () => {
    const outPath = join(testOutDir, 'legacy-routing.pdf');
    mocks.calls.length = 0;
    await convertImageToPdf('/in.ps', outPath, 300);
    expect(mocks.calls[0]?.command).toBe('gs');
    expect(mocks.calls[0]?.args).toContain('-dEPSCrop');
    expect(mocks.calls.some((c) => c.command === 'magick')).toBe(false);

    const aiPath = join(testOutDir, 'legacy.ai');
    await writeFile(aiPath, 'legacy Adobe Illustrator without PDF header');
    mocks.calls.length = 0;
    mocks.warnCalls.length = 0;
    await expect(convertImageToPdf(aiPath, outPath, 300, {
      pdfx4: {
        outputIntentProfileId: OUTPUT_INTENT_ID,
        outputIntentIccProfile: ICC_BYTES,
        rejectLegacyAi: true,
      },
    })).rejects.toThrow('R-ARTWORK-LEGACY-AI: Legacy non-PDF .ai artwork is rejected in PDF/X mode');
    expect(mocks.calls).toHaveLength(0);

    mocks.calls.length = 0;
    mocks.warnCalls.length = 0;
    await convertImageToPdf(aiPath, outPath, 300, {
      pdfx4: {
        outputIntentProfileId: OUTPUT_INTENT_ID,
        outputIntentIccProfile: ICC_BYTES,
        rejectLegacyAi: false,
      },
    });
    expect(mocks.calls[0]?.command).toBe('gs');
    expect(mocks.calls[0]?.args).toContain('-dEPSCrop');
    expect(mocks.calls.some((c) => c.command === 'magick')).toBe(false);
    expect(mocks.warnCalls.some((call) =>
      (call[1] as Record<string, unknown> | undefined)?.code === 'R-ARTWORK-LEGACY-AI'
    )).toBe(true);
  });

  it('WP-12: preserves DeviceGray for unprofiled grayscale and adds -auto-orient to both branches', async () => {
    const outPath = join(testOutDir, 'gray-preserve.pdf');
    mocks.impl = async (command, args) => {
      if (command === 'magick' && args[0] === 'identify') {
        return { stdout: '\nGray', stderr: '' };
      }
      await writeMockOutput(command, args);
      return { stdout: '', stderr: '' };
    };
    await convertImageToPdf('/in.tif', outPath, 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    });
    const convertCall = mocks.calls.find((call) => call.command === 'magick' && call.args.includes('-compress'));
    const args = convertCall?.args ?? [];
    expect(args).toContain('-colorspace');
    expect(args).toContain('Gray');
    expect(args).not.toContain('CMYK');
    const inputIdx = args.findIndex((token) => token.endsWith('/in.tif[0]'));
    expect(args[inputIdx + 1]).toBe('-auto-orient');

    mocks.calls.length = 0;
    await convertImageToPdf('/in.tif', outPath, 300);
    const nonX4 = mocks.calls[0]?.args ?? [];
    const nonX4InputIdx = nonX4.findIndex((token) => token.endsWith('/in.tif[0]'));
    expect(nonX4[nonX4InputIdx + 1]).toBe('-auto-orient');
  });

  it('WP-13: emits -depth 8 before compression in every raster PDF/X step branch', () => {
    for (const steps of [
      buildRasterPdfx4Steps({ inputPath: '/in.tif', outputPath: '/out.pdf', dpi: 300, stripIcc: true }),
      buildRasterPdfx4Steps({ inputPath: '/in.tif', outputPath: '/out.pdf', dpi: 300, stripIcc: false }),
      buildRasterPdfx4Steps({
        inputPath: '/in.tif',
        outputPath: '/out.pdf',
        dpi: 300,
        stripIcc: false,
        colorConvert: { inputIccPath: '/in.icc', outputIccPath: '/out.icc' },
      }),
    ]) {
      const args: readonly string[] = steps[0] ?? [];
      const depthIndex = args.indexOf('-depth');
      expect(depthIndex).toBeGreaterThan(-1);
      expect(args[depthIndex + 1]).toBe('8');
      expect(depthIndex).toBeLessThan(args.indexOf('-compress'));
    }
  });

  it('FC-06: identifies frame [0] only and warns for multi-frame non-PSD rasters via ping', async () => {
    const outPath = join(testOutDir, 'multiframe.pdf');
    const runWithFrames = async (inputPath: string, frames: string) => {
      mocks.calls.length = 0;
      mocks.warnCalls.length = 0;
      mocks.impl = async (command, args) => {
        if (command === 'magick' && args[0] === 'identify') {
          if (args.includes('-ping')) {
            return { stdout: `${frames}\n${frames}\n`, stderr: '' };
          }
          return { stdout: '\nGray\n', stderr: '' };
        }
        await writeMockOutput(command, args);
        return { stdout: '', stderr: '' };
      };
      await convertImageToPdf(inputPath, outPath, 300, {
        pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
      });
    };

    await runWithFrames('/in.tif', '2');
    const tifIdentifyCalls = mocks.calls.filter(
      (call) => call.command === 'magick' && call.args[0] === 'identify',
    );
    expect(tifIdentifyCalls).toHaveLength(2);
    expect(tifIdentifyCalls[0]?.args).toEqual([
      'identify',
      '-format',
      '%[profiles]\n%[colorspace]\n',
      `${resolve('/in.tif')}[0]`,
    ]);
    expect(tifIdentifyCalls[1]?.args).toEqual([
      'identify',
      '-ping',
      '-format',
      '%n\n',
      resolve('/in.tif'),
    ]);
    expect(mocks.warnCalls.some((call) =>
      String(call[0]) === 'Multi-frame raster image detected; only first frame [0] will be embedded'
    )).toBe(true);

    await runWithFrames('/in.psd', '3');
    const psdIdentifyCalls = mocks.calls.filter(
      (call) => call.command === 'magick' && call.args[0] === 'identify',
    );
    expect(psdIdentifyCalls).toHaveLength(1);
    expect(psdIdentifyCalls[0]?.args[3]).toBe(`${resolve('/in.psd')}[0]`);
    expect(mocks.warnCalls.some((call) =>
      String(call[0]) === 'Multi-frame raster image detected; only first frame [0] will be embedded'
    )).toBe(false);

    await runWithFrames('/in.tif', '1');
    expect(mocks.warnCalls.some((call) =>
      String(call[0]) === 'Multi-frame raster image detected; only first frame [0] will be embedded'
    )).toBe(false);
  });

  it('WP-13: rejects invalid or non-RGB custom srgbIccProfile before running external commands', async () => {
    mocks.calls.length = 0;
    await expect(convertImageToPdf('/in.tif', '/out.pdf', 300, {
      pdfx4: {
        outputIntentProfileId: OUTPUT_INTENT_ID,
        outputIntentIccProfile: ICC_BYTES,
        srgbIccProfile: new Uint8Array([1, 2, 3, 4]),
      },
    })).rejects.toThrow(/Invalid custom sRGB ICC profile/);
    expect(mocks.calls).toHaveLength(0);

    mocks.calls.length = 0;
    await expect(convertImageToPdf('/in.tif', '/out.pdf', 300, {
      pdfx4: {
        outputIntentProfileId: OUTPUT_INTENT_ID,
        outputIntentIccProfile: ICC_BYTES,
        srgbIccProfile: ICC_BYTES,
      },
    })).rejects.toThrow(/expected colour space RGB/);
    expect(mocks.calls).toHaveLength(0);
  });

  it('PDF/X conversion rejects Ghostscript < 10.02.0 before any pdfwrite call', async () => {
    mocks.gsVersionOutput = '10.00.0\n';
    const outPath = join(testOutDir, 'old-gs-rejected.pdf');
    await expect(convertImageToPdf('/in.eps', outPath, 300, {
      pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
    })).rejects.toThrow('R-ARTWORK-GS-VERSION-UNSUPPORTED');
    expect(mocks.calls).toHaveLength(0);
    expect(mocks.versionCalls.length).toBeGreaterThan(0);
  });

  it('honors GS_BIN for probe, non-PDF/X conversion, and PDF/X conversion', async () => {
    const previous = process.env.GS_BIN;
    process.env.GS_BIN = '/custom/bin/gs';
    try {
      mocks.impl = async (_command, args) => {
        const outArg = args.find((arg) => arg.startsWith('-sOutputFile='));
        if (outArg !== undefined) {
          await writeFile(outArg.slice('-sOutputFile='.length), 'PDF');
        }
        return { stdout: '', stderr: '' };
      };
      const probePath = join(testOutDir, 'gs-bin-probe.pdf');
      await convertArtworkToProbePdf('/in.eps', probePath);
      expect(mocks.calls.at(-1)?.command).toBe('/custom/bin/gs');
      mocks.calls.length = 0;

      const outPath = join(testOutDir, 'gs-bin-out.pdf');
      await convertImageToPdf('/in.eps', outPath, 300);
      expect(mocks.calls.at(-1)?.command).toBe('/custom/bin/gs');
      mocks.calls.length = 0;

      await convertImageToPdf('/in.eps', outPath, 300, {
        pdfx4: { outputIntentProfileId: OUTPUT_INTENT_ID, outputIntentIccProfile: ICC_BYTES },
      });
      expect(mocks.calls.at(-1)?.command).toBe('/custom/bin/gs');
      expect(mocks.versionCalls.some((call) => call.command === '/custom/bin/gs')).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.GS_BIN;
      else process.env.GS_BIN = previous;
    }
  });

  it('WP-14: getStandardSrgbIccProfile returns an isolated copy', () => {
    const first = getStandardSrgbIccProfile();
    const expectedFirstByte = first[0];
    first[0] = 0xff;
    expect(getStandardSrgbIccProfile()[0]).toBe(expectedFirstByte);
  });
});
