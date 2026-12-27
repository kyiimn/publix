import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrintControlTarget } from '../lib/print-control.js';

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  getTempDir: vi.fn(),
  fetchPrintControl: vi.fn(),
  parseOutputTarget: vi.fn(),
  buildFilename: vi.fn(),
  updateStatus: vi.fn(),
  updateStatusWithError: vi.fn(),
  sleep: vi.fn(),
  storageGetPath: vi.fn(),
  storageWriteRaw: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock('node:child_process', () => ({
  execFile: mocks.execFile,
}));

vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    getTempDir: mocks.getTempDir,
    createLogger: () => ({
      debug: vi.fn(),
      log: vi.fn(),
      warn: mocks.loggerWarn,
      error: vi.fn(),
    }),
  };
});

vi.mock('@publix/cts-storage', () => ({
  buildStoragePath: () => 'press-pdf/company/pc-pdf-1.pdf',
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

const { generatePcPdf } = await import('./pdf.js');

type ExecCallback = (error: Error | null, stdout?: string, stderr?: string) => void;

let tempRoot: string;

const makeTarget = (overrides: Partial<PrintControlTarget> = {}): PrintControlTarget => ({
  uid: 'pc-pdf-1',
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

const makeOutput = (pdfTarget: unknown, enableTiff = false): NonNullable<PrintControlTarget['output']> => ({
  enablePdf: true,
  enablePressPdf: true,
  enableTiff,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget,
  pressPdfTarget: null,
  tiffTarget: null,
  pdfStandardRaw: 'NONE',
  pdfx4OutputIntent: null,
  pdfx1aFlattenDpi: null,
  pdfx1aFlattenQuality: null,
});

const outputPathFromArgs = (args: string[]): string =>
  args.find((arg) => arg.startsWith('-sOutputFile='))?.slice('-sOutputFile='.length) ?? '';

beforeEach(async () => {
  vi.resetAllMocks();
  tempRoot = await mkdtemp(join(tmpdir(), 'publix-pdf-test-'));
  mocks.getTempDir.mockResolvedValue(tempRoot);
  mocks.storageGetPath.mockReturnValue(join(tempRoot, 'press.pdf'));
  mocks.parseOutputTarget.mockReturnValue(null);
  mocks.buildFilename.mockReturnValue('out');
  mocks.updateStatus.mockResolvedValue(undefined);
  mocks.updateStatusWithError.mockResolvedValue(undefined);
  mocks.storageWriteRaw.mockResolvedValue(undefined);
  delete process.env.PDF_GS_TIMEOUT_MS;
  delete process.env.PDF_GS_MAX_BUFFER_BYTES;
  mocks.execFile.mockImplementation(
    (_command: string, args: string[], _options: unknown, callback: ExecCallback) => {
      const outputPath = outputPathFromArgs(args);
      void writeFile(outputPath, '%PDF-1.4').then(
        () => callback(null, '', ''),
        (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))),
      );
    },
  );
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
  delete process.env.PDF_GS_TIMEOUT_MS;
  delete process.env.PDF_GS_MAX_BUFFER_BYTES;
});

describe('generatePcPdf', () => {
  it('uses a UUID temp filename, passes timeout/maxBuffer, and removes the temp PDF', async () => {
    await generatePcPdf(makeTarget());

    expect(mocks.execFile).toHaveBeenCalledTimes(1);
    const [command, args, options] = mocks.execFile.mock.calls[0] as [
      string,
      string[],
      { timeout: number; maxBuffer: number },
    ];
    expect(command).toBe('gs');
    const outputPath = outputPathFromArgs(args);
    expect(outputPath).toMatch(new RegExp(`^${tempRoot}/pc_pc-pdf-1_[0-9a-f-]{36}\\.pdf$`));
    expect(options).toEqual({ timeout: 5 * 60 * 1000, maxBuffer: 10 * 1024 * 1024 });
    expect(existsSync(outputPath)).toBe(false);
    expect(mocks.updateStatus).toHaveBeenNthCalledWith(1, 'pc-pdf-1', 'PDF_GEN', 1);
    expect(mocks.updateStatus).toHaveBeenNthCalledWith(
      2,
      'pc-pdf-1',
      'COMPLETE',
      1,
      { pdfAt: expect.any(Date) },
    );
  });

  it('honors Ghostscript timeout and maxBuffer environment overrides', async () => {
    process.env.PDF_GS_TIMEOUT_MS = '1234';
    process.env.PDF_GS_MAX_BUFFER_BYTES = '5678';

    await generatePcPdf(makeTarget());

    const options = mocks.execFile.mock.calls[0]?.[2] as { timeout: number; maxBuffer: number };
    expect(options).toEqual({ timeout: 1234, maxBuffer: 5678 });
  });

  it('FC-15: warns and falls back to defaults for invalid numeric env values', async () => {
    process.env.PDF_GS_TIMEOUT_MS = '0';
    process.env.PDF_GS_MAX_BUFFER_BYTES = '5m';

    await generatePcPdf(makeTarget());

    const options = mocks.execFile.mock.calls[0]?.[2] as { timeout: number; maxBuffer: number };
    expect(options).toEqual({ timeout: 5 * 60 * 1000, maxBuffer: 10 * 1024 * 1024 });
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      'Invalid positive integer environment variable; falling back to default',
      expect.objectContaining({ envName: 'PDF_GS_TIMEOUT_MS', value: '0' }),
    );
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      'Invalid positive integer environment variable; falling back to default',
      expect.objectContaining({ envName: 'PDF_GS_MAX_BUFFER_BYTES', value: '5m' }),
    );
  });

  it('rejects FTP targets before Ghostscript execution', async () => {
    mocks.parseOutputTarget.mockReturnValue({ type: 'FTP', filename: 'out' });
    const target = makeTarget({
      output: makeOutput({ type: 'FTP', filename: 'out', ftp_host: 'ftp.example.com', ftp_port: 21 }),
    });

    await expect(generatePcPdf(target)).rejects.toThrow(/FTP delivery target is not implemented for PDF output/);

    expect(mocks.execFile).not.toHaveBeenCalled();
    expect(mocks.updateStatus).toHaveBeenCalledTimes(1);
    expect(mocks.updateStatus).toHaveBeenCalledWith('pc-pdf-1', 'PDF_GEN', 1);
  });

  it('saves LOCAL delivery output and transitions to TIFF when TIFF is enabled', async () => {
    mocks.parseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'pc' });
    const target = makeTarget({ output: makeOutput({ type: 'LOCAL', filename: 'pc' }, true) });

    await generatePcPdf(target);

    expect(mocks.storageWriteRaw).toHaveBeenCalledTimes(1);
    const [outputPath, buffer] = mocks.storageWriteRaw.mock.calls[0] as [string, Buffer];
    expect(outputPath).toBe('/mock/output/pdf/out.pdf');
    expect(buffer.toString('utf-8')).toBe('%PDF-1.4');
    expect(mocks.updateStatus).toHaveBeenLastCalledWith(
      'pc-pdf-1',
      'TIFF',
      1,
      { pdfAt: expect.any(Date) },
    );
  });

  it('cleans the temp PDF and surfaces the error when Ghostscript fails', async () => {
    mocks.execFile.mockImplementation(
      (_command: string, _args: string[], _options: unknown, callback: ExecCallback) => {
        callback(new Error('gs failed'));
      },
    );

    await expect(generatePcPdf(makeTarget())).rejects.toThrow('gs failed');

    const args = mocks.execFile.mock.calls[0]?.[1] as string[];
    expect(existsSync(outputPathFromArgs(args))).toBe(false);
    expect(mocks.updateStatus).toHaveBeenCalledTimes(1);
    expect(mocks.updateStatus).toHaveBeenCalledWith('pc-pdf-1', 'PDF_GEN', 1);
  });
});
