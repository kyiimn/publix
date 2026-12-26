import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FLATTEN_DPI,
  DEFAULT_FLATTEN_QUALITY,
  FLATTEN_EXEC_OPTIONS,
  FLATTEN_PDF_BIN_ENV,
  flattenPdf,
  resolveFlattenPdfBin,
} from './flatten-pdf.js';

type ExecFileCall = { command: string; args: string[]; options?: unknown };

const execMocks = vi.hoisted(() => ({
  calls: [] as ExecFileCall[],
  failWith: null as { message: string; stderr?: string } | null,
  skipWrite: false,
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const fsp = await import('node:fs/promises');
  const { dirname } = await import('node:path');
  const execFile = (): void => {
    throw new Error('callback form not expected in tests');
  };
  (execFile as unknown as Record<symbol, unknown>)[promisify.custom] = async (
    command: string,
    args: string[],
    options?: unknown,
  ): Promise<{ stdout: string; stderr: string }> => {
    execMocks.calls.push({ command, args, options });
    if (execMocks.failWith !== null) {
      const error = new Error(execMocks.failWith.message) as Error & { stderr?: string };
      if (execMocks.failWith.stderr !== undefined) error.stderr = execMocks.failWith.stderr;
      throw error;
    }
    const out = args[2];
    if (out !== undefined && !execMocks.skipWrite) {
      await fsp.mkdir(dirname(out), { recursive: true });
      await fsp.writeFile(out, 'flat');
    }
    return { stdout: '', stderr: '' };
  };
  return { execFile };
});

let workDir: string;
let inputPath: string;
let outputPath: string;
let originalBinEnv: string | undefined;
const tempOutputPattern = (output: string): RegExp =>
  new RegExp(`^${output.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[^/]+\.pdf$/, '\\.[^/]+\\.tmp$')}$`);

beforeAll(async () => {
  workDir = await fs.mkdtemp(join(tmpdir(), 'flatten-pdf-'));
  inputPath = join(workDir, 'in.pdf');
  outputPath = join(workDir, 'out.pdf');
  await fs.writeFile(inputPath, 'pdf');
  originalBinEnv = process.env[FLATTEN_PDF_BIN_ENV];
});

afterAll(async () => {
  if (originalBinEnv === undefined) delete process.env[FLATTEN_PDF_BIN_ENV];
  else process.env[FLATTEN_PDF_BIN_ENV] = originalBinEnv;
  await fs.rm(workDir, { recursive: true, force: true });
});

beforeEach(() => {
  execMocks.calls.length = 0;
  execMocks.failWith = null;
  execMocks.skipWrite = false;
  delete process.env[FLATTEN_PDF_BIN_ENV];
});

describe('resolveFlattenPdfBin', () => {
  it('falls back to the repo CMake build output when the env var is unset or empty', () => {
    const bin = resolveFlattenPdfBin({});
    expect(bin.endsWith('flatten-pdf')).toBe(true);
    expect(resolveFlattenPdfBin({ [FLATTEN_PDF_BIN_ENV]: '' })).toBe(bin);
  });

  it('resolves the PDF_FLATTEN_BIN override to an absolute path', () => {
    const resolved = resolveFlattenPdfBin({ [FLATTEN_PDF_BIN_ENV]: '/opt/bin/flatten-pdf' });
    expect(resolved).toBe('/opt/bin/flatten-pdf');
  });
});

describe('flattenPdf', () => {
  it('invokes flatten with input, output and dpi via execFile with timeout and maxBuffer', async () => {
    await flattenPdf(inputPath, outputPath);
    expect(execMocks.calls).toEqual([
      {
        command: expect.stringMatching(/flatten-pdf$/),
        args: [
          'flatten',
          inputPath,
          expect.stringMatching(tempOutputPattern(outputPath)),
          String(DEFAULT_FLATTEN_DPI),
          String(DEFAULT_FLATTEN_QUALITY),
        ],
        options: FLATTEN_EXEC_OPTIONS,
      },
    ]);
  });

  it('honours a custom dpi', async () => {
    await flattenPdf(inputPath, outputPath, { dpi: 200 });
    expect(execMocks.calls[0]?.args).toEqual([
      'flatten',
      inputPath,
      expect.stringMatching(tempOutputPattern(outputPath)),
      '200',
      String(DEFAULT_FLATTEN_QUALITY),
    ]);
  });

  it('honours a custom quality', async () => {
    await flattenPdf(inputPath, outputPath, { quality: 75 });
    expect(execMocks.calls[0]?.args).toEqual([
      'flatten',
      inputPath,
      expect.stringMatching(tempOutputPattern(outputPath)),
      String(DEFAULT_FLATTEN_DPI),
      '75',
    ]);
  });

  it('rejects a quality outside 0..100 or non-finite before invoking the binary', async () => {
    await expect(flattenPdf(inputPath, outputPath, { quality: -1 })).rejects.toThrow(/quality/);
    await expect(flattenPdf(inputPath, outputPath, { quality: 100.1 })).rejects.toThrow(/quality/);
    await expect(flattenPdf(inputPath, outputPath, { quality: Number.NaN })).rejects.toThrow(/quality/);
    expect(execMocks.calls).toHaveLength(0);
  });

  it('rejects a non-positive or non-finite dpi before invoking the binary', async () => {
    await expect(flattenPdf(inputPath, outputPath, { dpi: 0 })).rejects.toThrow(/dpi/);
    await expect(flattenPdf(inputPath, outputPath, { dpi: Number.NaN })).rejects.toThrow(/dpi/);
    expect(execMocks.calls).toHaveLength(0);
  });

  it('rejects when the input does not exist', async () => {
    await expect(flattenPdf(join(workDir, 'missing.pdf'), outputPath)).rejects.toThrow(/does not exist/);
    expect(execMocks.calls).toHaveLength(0);
  });

  it('rejects when the input is empty', async () => {
    const emptyPath = join(workDir, 'empty.pdf');
    await fs.writeFile(emptyPath, '');
    await expect(flattenPdf(emptyPath, outputPath)).rejects.toThrow(/empty/);
    expect(execMocks.calls).toHaveLength(0);
  });

  it('rejects when input and output refer to the same file', async () => {
    await expect(flattenPdf(inputPath, inputPath)).rejects.toThrow(/must differ/);
    expect(execMocks.calls).toHaveLength(0);
  });

  it('surfaces captured stderr on a non-zero exit', async () => {
    execMocks.failWith = { message: 'flatten crashed', stderr: 'bad pdf: broken xref\n' };
    await expect(flattenPdf(inputPath, outputPath)).rejects.toThrow(/bad pdf: broken xref/);
  });

  it('surfaces the error message when the binary fails without stderr', async () => {
    execMocks.failWith = { message: 'spawn flatten-pdf ENOENT' };
    await expect(flattenPdf(inputPath, outputPath)).rejects.toThrow(/spawn flatten-pdf ENOENT/);
  });

  it('rejects when the binary exits 0 but produces no output file', async () => {
    const missingOutput = join(workDir, 'never-written.pdf');
    execMocks.skipWrite = true;
    await expect(flattenPdf(inputPath, missingOutput)).rejects.toThrow(/missing or empty output/);
  });
});
