import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrintControlTarget } from '../lib/print-control.js';

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  getTiffDimensions: vi.fn(),
  tiffToGrayRaw: vi.fn(),
  trapCompositeCmyk: vi.fn(),
  getTempDir: vi.fn(),
  fetchPrintControl: vi.fn(),
  parseOutputTarget: vi.fn(),
  buildFilename: vi.fn(),
  updateStatus: vi.fn(),
  updateStatusWithError: vi.fn(),
  sleep: vi.fn(),
  storageGetPath: vi.fn(),
  storageWriteRaw: vi.fn(),
  resolvePdfx4IccDir: vi.fn(),
}));

vi.mock('node:child_process', () => ({
  execFile: mocks.execFile,
}));

vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return { ...actual, getTempDir: mocks.getTempDir };
});

vi.mock('@publix/imaging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/imaging')>();
  return {
    ...actual,
    getTiffDimensions: mocks.getTiffDimensions,
    tiffToGrayRaw: mocks.tiffToGrayRaw,
    trapCompositeCmyk: mocks.trapCompositeCmyk,
  };
});

vi.mock('@publix/pdf-renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/pdf-renderer')>();
  return { ...actual, resolvePdfx4IccDir: mocks.resolvePdfx4IccDir };
});

vi.mock('@publix/cts-storage', () => ({
  buildStoragePath: () => 'press-pdf/company/pc-tiff-1.pdf',
  buildStorageDir: () => '/mock/output',
}));

vi.mock('../lib/print-control.js', () => ({
  fetchPrintControl: mocks.fetchPrintControl,
}));

vi.mock('../lib/storage.js', () => ({
  storage: {
    getPath: mocks.storageGetPath,
    writeRaw: mocks.storageWriteRaw,
  },
}));

vi.mock('../lib/output-target.js', () => ({
  parseOutputTarget: mocks.parseOutputTarget,
  buildFilename: mocks.buildFilename,
  updateStatus: mocks.updateStatus,
  updateStatusWithError: mocks.updateStatusWithError,
  sleep: mocks.sleep,
}));

const { generateTiffPlates } = await import('./tiff.js');
const { generateTiffPlates: generateTiff2Plates } = await import('./tiff2.js');

type ExecCallback = (error: Error | null, stdout?: string, stderr?: string) => void;

let tempRoot: string;

const makeTarget = (overrides: Partial<PrintControlTarget> = {}): PrintControlTarget => ({
  uid: 'pc-tiff-1',
  version: 1,
  companyUid: 'company-1',
  pubDate: '20261227',
  output: null,
  mediaId: 1,
  editionId: 1,
  sectionCode: 'A1',
  regionCode: 'S',
  adRegionCode: null,
  page: 1,
  colorType: 'CMYK',
  ...overrides,
});

const makeOutput = (pdfx4OutputIntent: string | null): NonNullable<PrintControlTarget['output']> => ({
  enablePdf: false,
  enablePressPdf: true,
  enableTiff: false,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget: null,
  pressPdfTarget: null,
  tiffTarget: null,
  pdfStandardRaw: 'PDFX4',
  pdfx4OutputIntent,
  pdfx1aFlattenDpi: null,
  pdfx1aFlattenQuality: null,
});

const extractOutputPath = (args: string[]): string | null =>
  args.find((arg) => arg.startsWith('-sOutputFile='))?.slice('-sOutputFile='.length) ?? null;

const writeOutput = async (targetPath: string, content: string): Promise<void> => {
  await writeFile(targetPath, content);
};

beforeEach(async () => {
  vi.resetAllMocks();
  tempRoot = await mkdtemp(join(tmpdir(), 'publix-tiff-test-'));
  mocks.getTempDir.mockResolvedValue(tempRoot);
  mocks.storageGetPath.mockReturnValue(join(tempRoot, 'press.pdf'));
  mocks.resolvePdfx4IccDir.mockReturnValue('/mock/default-icc');
  mocks.getTiffDimensions.mockResolvedValue({ width: 100, height: 120 });
  mocks.parseOutputTarget.mockReturnValue(null);
  mocks.buildFilename.mockReturnValue('out');
  mocks.updateStatus.mockResolvedValue(undefined);
  mocks.updateStatusWithError.mockResolvedValue(undefined);
  mocks.tiffToGrayRaw.mockImplementation(async (_src: string, dst: string) => {
    await writeFile(dst, 'gray-raw');
  });
  mocks.execFile.mockImplementation(
    (command: string, args: string[], _options: unknown, callback: ExecCallback) => {
      const run = async (): Promise<void> => {
        if (command === 'magick') {
          const outPath = args.at(-1);
          if (outPath !== undefined) await writeOutput(outPath, 'magick-out');
        } else if (command === 'gs') {
          const outPath = extractOutputPath(args);
          if (outPath !== null) await writeOutput(outPath, 'gs-out');
        } else if (command === 'touch') {
          const outPath = args.at(-1);
          if (outPath !== undefined) await writeOutput(outPath, '');
        }
      };
      void run().then(
        () => callback(null, '', ''),
        (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))),
      );
    },
  );
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
  delete process.env.PDFX4_ICC_DIR;
  delete process.env.TIFF_EXEC_TIMEOUT_MS;
  delete process.env.TIFF_EXEC_MAX_BUFFER_BYTES;
  delete process.env.TIFF2_EXEC_TIMEOUT_MS;
  delete process.env.TIFF2_EXEC_MAX_BUFFER_BYTES;
});

describe('generateTiffPlates (CapTrap)', () => {
  it('reads TIFF dimensions before deleting CMYK plate sources and uses SAFER execFile options', async () => {
    const events: string[] = [];
    mocks.getTiffDimensions.mockImplementation(async (dimPath: string) => {
      events.push(`dims:${existsSync(dimPath)}`);
      return { width: 100, height: 120 };
    });
    mocks.tiffToGrayRaw.mockImplementation(async (src: string, dst: string) => {
      events.push(`extract:${existsSync(src)}`);
      await writeFile(dst, 'gray-raw');
    });

    await generateTiffPlates(makeTarget());

    expect(mocks.getTiffDimensions).toHaveBeenCalledTimes(1);
    expect(mocks.tiffToGrayRaw).toHaveBeenCalledTimes(4);
    expect(events[0]).toBe('dims:true');
    expect(events.slice(1)).toEqual(['extract:true', 'extract:true', 'extract:true', 'extract:true']);
    const dimOrder = mocks.getTiffDimensions.mock.invocationCallOrder[0] ?? 0;
    const extractOrder = mocks.tiffToGrayRaw.mock.invocationCallOrder[0] ?? 0;
    expect(dimOrder).toBeLessThan(extractOrder);

    const gsCalls = mocks.execFile.mock.calls.filter(
      (call: unknown[]) => call[0] === 'gs',
    ) as Array<[string, string[], unknown]>;
    expect(gsCalls).toHaveLength(5);
    for (const [, args, options] of gsCalls) {
      expect(args).toContain('-dSAFER');
      expect(args).not.toContain('-dNOSAFER');
      expect(args.some((arg: string) => arg.startsWith('--permit-file-read='))).toBe(true);
      expect(options).toEqual({
        timeout: 5 * 60 * 1000,
        maxBuffer: 16 * 1024 * 1024,
      });
    }
    expect(await readdir(tempRoot)).toEqual([]);
    const workDirArg = (mocks.tiffToGrayRaw.mock.calls[0]?.[0] as string | undefined) ?? '';
    expect(workDirArg).toMatch(new RegExp(`^${tempRoot}/tiff_work_pc-tiff-1_[0-9a-f-]{36}/temp_plate_Cyan\\.tif$`));
    const plateOutputArg = gsCalls[1]?.[1].find((arg: string) => arg.startsWith('-sOutputFile='));
    expect(plateOutputArg).toMatch(
      new RegExp(`^-sOutputFile=${tempRoot}/tiff_out_pc-tiff-1_[0-9a-f-]{36}_Cyan\\.tif$`),
    );
    expect(mocks.updateStatus).toHaveBeenLastCalledWith(
      'pc-tiff-1',
      'COMPLETE',
      1,
      { psAt: expect.any(Date) },
    );
  });

  it('throws with plate context on raw extraction failure, does not create a 0-byte plate, and cleans workDir', async () => {
    let workDir = '';
    mocks.tiffToGrayRaw.mockImplementationOnce(async (src: string) => {
      workDir = dirname(src);
      throw new Error('decode failed');
    });

    await expect(generateTiffPlates(makeTarget())).rejects.toThrow(
      /Failed to extract TIFF plate Cyan from .*decode failed/,
    );

    expect(workDir).toMatch(/^.*\/tiff_work_pc-tiff-1_[0-9a-f-]{36}$/);
    expect(mocks.execFile.mock.calls.some(([command]) => command === 'touch')).toBe(false);
    expect(existsSync(workDir)).toBe(false);
    expect(mocks.updateStatus).not.toHaveBeenCalledWith(
      'pc-tiff-1',
      'COMPLETE',
      1,
      expect.anything(),
    );
  });

  it('resolves ICC directory from PDFX4_ICC_DIR and selected OutputIntent preset', async () => {
    process.env.PDFX4_ICC_DIR = '/custom/icc';
    await generateTiffPlates(makeTarget({ output: makeOutput('fogra39') }));

    const gsSepCall = mocks.execFile.mock.calls.find(
      ([command, args]) => command === 'gs' && args.includes('-sDEVICE=tiffscaled32'),
    );
    expect(gsSepCall?.[1]).toContain('-sOutputICCProfile=/custom/icc/ISOcoated_v2_eci.icc');
    expect(gsSepCall?.[1]).toContain('-sDefaultCMYKProfile=/custom/icc/ISOcoated_v2_eci.icc');
    expect(gsSepCall?.[1]).toContain('--permit-file-read=/custom/icc/ISOcoated_v2_eci.icc');
  });

  it('falls back to default ICC directory and WAN-IFRA preset when OutputIntent is unset', async () => {
    await generateTiffPlates(makeTarget());

    const gsSepCall = mocks.execFile.mock.calls.find(
      ([command, args]) => command === 'gs' && args.includes('-sDEVICE=tiffscaled32'),
    );
    expect(gsSepCall?.[1]).toContain('-sOutputICCProfile=/mock/default-icc/WAN-IFRAnewspaper26v5.icc');
    expect(gsSepCall?.[1]).toContain(
      '-sDefaultCMYKProfile=/mock/default-icc/WAN-IFRAnewspaper26v5.icc',
    );
  });

  it('uses the selected preset for input CMYK and grayscale output profile in GRAY mode', async () => {
    process.env.PDFX4_ICC_DIR = '/custom/icc';
    await generateTiffPlates(makeTarget({
      colorType: 'GRAY',
      output: makeOutput('japan-color-2001-coated'),
    }));

    const gsSepCall = mocks.execFile.mock.calls.find(
      ([command, args]) => command === 'gs' && args.includes('-sDEVICE=tiffgray'),
    );
    expect(gsSepCall?.[1]).toContain('-sDefaultCMYKProfile=/custom/icc/JapanColor2001Coated.icc');
    expect(gsSepCall?.[1]).toContain(
      '-sOutputICCProfile=/custom/icc/WAN-IFRAnewspaper26v5_gr.icc',
    );
  });

  it('rejects unknown OutputIntent presets before invoking Ghostscript and cleans workDir', async () => {
    await expect(generateTiffPlates(makeTarget({ output: makeOutput('unknown-preset') }))).rejects.toThrow(
      /Unknown PDF\/X-4 output intent preset for TIFF generation/,
    );
    expect(mocks.execFile).not.toHaveBeenCalled();
    expect(await readdir(tempRoot)).toEqual([]);
  });

  it('saves LOCAL TIFF outputs and cleans temporary plate files', async () => {
    mocks.parseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'plate' });
    mocks.storageWriteRaw.mockResolvedValue(undefined);

    await generateTiffPlates(makeTarget({
      output: {
        ...makeOutput(null),
        enableTiff: true,
        tiffTarget: { type: 'LOCAL', filename: 'plate' },
      },
    }));

    expect(mocks.storageWriteRaw).toHaveBeenCalledTimes(4);
    const firstCall = mocks.storageWriteRaw.mock.calls[0];
    expect(firstCall?.[0]).toBe('/mock/output/tiff/out_C.tif');
    expect(await readdir(tempRoot)).toEqual([]);
  });

  it('uses distinct UUID work/output paths for concurrent calls with the same target uid', async () => {
    const dirs: string[] = [];
    mocks.tiffToGrayRaw.mockImplementation(async (src: string, dst: string) => {
      dirs.push(dirname(src));
      await writeFile(dst, 'gray-raw');
    });

    await generateTiffPlates(makeTarget());
    await generateTiffPlates(makeTarget());

    expect(dirs).toHaveLength(8);
    expect(dirs[0]).not.toBe(dirs[4]);
    expect(dirs[0]).toMatch(new RegExp(`^${tempRoot}/tiff_work_pc-tiff-1_[0-9a-f-]{36}$`));
    expect(dirs[4]).toMatch(new RegExp(`^${tempRoot}/tiff_work_pc-tiff-1_[0-9a-f-]{36}$`));
  });

  it('rejects FTP TIFF targets before creating a work directory or invoking Ghostscript', async () => {
    mocks.parseOutputTarget.mockReturnValue({ type: 'FTP', filename: 'out' });
    const target = makeTarget({
      output: {
        ...makeOutput(null),
        enableTiff: true,
        tiffTarget: { type: 'FTP', filename: 'out', ftp_host: 'ftp.example.com', ftp_port: 21 },
      },
    });

    await expect(generateTiffPlates(target)).rejects.toThrow(/FTP delivery target is not implemented for TIFF output/);
    expect(mocks.execFile).not.toHaveBeenCalled();
    expect(await readdir(tempRoot)).toEqual([]);
  });

  it('honors TIFF exec timeout/maxBuffer env overrides and escapes newlines in PostScript paths', async () => {
    process.env.TIFF_EXEC_TIMEOUT_MS = '1234';
    process.env.TIFF_EXEC_MAX_BUFFER_BYTES = '5678';
    const base = join(tempRoot, 'line\nbreak');
    mocks.getTempDir.mockResolvedValue(base);

    await generateTiffPlates(makeTarget());

    const gsCalls = mocks.execFile.mock.calls.filter(
      (call: unknown[]) => call[0] === 'gs',
    ) as Array<[string, string[], unknown]>;
    expect(gsCalls.length).toBeGreaterThan(0);
    for (const [, , options] of gsCalls) {
      expect(options).toEqual({ timeout: 1234, maxBuffer: 5678 });
    }
    const plateCall = gsCalls.find(([, args]) => args.includes('-sDEVICE=tiffg4'));
    const psArg = plateCall?.[1].at(-1) ?? '';
    expect(psArg).toContain('\\n');
    expect(psArg).not.toContain('\n');
  });

  it('falls back to TIFF_EXEC_* when TIFF2_EXEC_* env values are empty or whitespace', async () => {
    process.env.TIFF_EXEC_TIMEOUT_MS = '1234';
    process.env.TIFF_EXEC_MAX_BUFFER_BYTES = '5678';
    process.env.TIFF2_EXEC_TIMEOUT_MS = '';
    process.env.TIFF2_EXEC_MAX_BUFFER_BYTES = '   ';

    await generateTiff2Plates(makeTarget({ colorType: 'GRAY' }));

    const gsCalls = mocks.execFile.mock.calls.filter(
      (call: unknown[]) => call[0] === 'gs',
    ) as Array<[string, string[], unknown]>;
    expect(gsCalls.length).toBeGreaterThan(0);
    for (const [, , options] of gsCalls) {
      expect(options).toEqual({ timeout: 1234, maxBuffer: 5678 });
    }
  });
});

describe('generateTiffPlates (custom trap)', () => {
  it('uses trapCompositeCmyk plate paths, reads dimensions before extraction, and cleans workDir', async () => {
    const events: string[] = [];
    mocks.trapCompositeCmyk.mockImplementation(async ({ workDir }: { workDir: string }) => {
      const plates = {
        C: join(workDir, 'run_plate_Cyan.tif'),
        M: join(workDir, 'run_plate_Magenta.tif'),
        Y: join(workDir, 'run_plate_Yellow.tif'),
        K: join(workDir, 'run_plate_Black.tif'),
      };
      await Promise.all(Object.values(plates).map((path) => writeFile(path, 'plate')));
      return plates;
    });
    mocks.getTiffDimensions.mockImplementation(async (dimPath: string) => {
      events.push(`dims:${existsSync(dimPath)}`);
      return { width: 100, height: 120 };
    });
    mocks.tiffToGrayRaw.mockImplementation(async (src: string, dst: string) => {
      events.push(`extract:${existsSync(src)}`);
      await writeFile(dst, 'gray-raw');
    });

    await generateTiff2Plates(makeTarget());

    expect(events[0]).toBe('dims:true');
    expect(events.slice(1)).toEqual(['extract:true', 'extract:true', 'extract:true', 'extract:true']);
    expect(mocks.trapCompositeCmyk).toHaveBeenCalledTimes(1);
    const trapWorkDir = (mocks.trapCompositeCmyk.mock.calls[0]?.[0] as { workDir?: string } | undefined)?.workDir ?? '';
    expect(trapWorkDir).toMatch(new RegExp(`^${tempRoot}/tiff2_work_pc-tiff-1_[0-9a-f-]{36}$`));
    expect(existsSync(trapWorkDir)).toBe(false);
    expect(await readdir(tempRoot)).toEqual([]);
    const gsCalls = mocks.execFile.mock.calls.filter(([command]) => command === 'gs');
    for (const [, args] of gsCalls) {
      expect(args).toContain('-dSAFER');
      expect(args).not.toContain('-dNOSAFER');
    }
  });

  it('throws on raw extraction failure without touch fallback and cleans workDir', async () => {
    mocks.trapCompositeCmyk.mockImplementation(async ({ workDir }: { workDir: string }) => {
      const plates = {
        C: join(workDir, 'run_plate_Cyan.tif'),
        M: join(workDir, 'run_plate_Magenta.tif'),
        Y: join(workDir, 'run_plate_Yellow.tif'),
        K: join(workDir, 'run_plate_Black.tif'),
      };
      await Promise.all(Object.values(plates).map((path) => writeFile(path, 'plate')));
      return plates;
    });
    mocks.tiffToGrayRaw.mockRejectedValueOnce(new Error('trap decode failed'));

    await expect(generateTiff2Plates(makeTarget())).rejects.toThrow(
      /Failed to extract TIFF plate Cyan from .*trap decode failed/,
    );
    expect(mocks.execFile.mock.calls.some(([command]) => command === 'touch')).toBe(false);
    expect(await readdir(tempRoot)).toEqual([]);
  });
});
