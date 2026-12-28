import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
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
  iccReads: [] as { path: string; content: Buffer }[],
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
    const iccIndex = args.indexOf('--icc');
    if (iccIndex !== -1 && typeof args[iccIndex + 1] === 'string') {
      const iccPath = args[iccIndex + 1] as string;
      execMocks.iccReads.push({ path: iccPath, content: await fsp.readFile(iccPath) });
    }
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
  execMocks.iccReads.length = 0;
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

  it('resolves the monorepo binary from Vite bundle entry paths (CTS and DTP)', async () => {
    const tempRoot = await fs.mkdtemp(join(tmpdir(), 'flatten-pdf-vite-entry-'));
    try {
      const expectedBin = join(tempRoot, 'packages', 'pdf-flatten', 'build', 'flatten-pdf');
      await fs.mkdir(dirname(expectedBin), { recursive: true });
      await fs.writeFile(expectedBin, '');

      const ctsUrl = pathToFileURL(join(tempRoot, 'apps', 'cts', 'pdf-gen', 'dist', 'app.js')).href;
      const dtpUrl = pathToFileURL(join(tempRoot, 'apps', 'dtp', 'pdf-gen', 'dist', 'index.js')).href;

      expect(resolveFlattenPdfBin({}, { fromUrl: ctsUrl })).toBe(expectedBin);
      expect(resolveFlattenPdfBin({}, { fromUrl: dtpUrl })).toBe(expectedBin);
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('resolves the monorepo binary from a Vite bundle chunk path', async () => {
    const tempRoot = await fs.mkdtemp(join(tmpdir(), 'flatten-pdf-vite-chunk-'));
    try {
      const expectedBin = join(tempRoot, 'packages', 'pdf-flatten', 'build', 'flatten-pdf');
      await fs.mkdir(dirname(expectedBin), { recursive: true });
      await fs.writeFile(expectedBin, '');

      const fromUrl = pathToFileURL(
        join(tempRoot, 'apps', 'cts', 'pdf-gen', 'dist', 'chunks', 'render-abc123.js'),
      ).href;

      expect(resolveFlattenPdfBin({}, { fromUrl })).toBe(expectedBin);
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('resolves the monorepo binary from the source execution path', async () => {
    const tempRoot = await fs.mkdtemp(join(tmpdir(), 'flatten-pdf-source-path-'));
    try {
      const expectedBin = join(tempRoot, 'packages', 'pdf-flatten', 'build', 'flatten-pdf');
      await fs.mkdir(dirname(expectedBin), { recursive: true });
      await fs.writeFile(expectedBin, '');

      const fromUrl = pathToFileURL(
        join(tempRoot, 'packages', 'pdf-renderer', 'src', 'document-pdf', 'flatten-pdf.ts'),
      ).href;

      expect(resolveFlattenPdfBin({}, { fromUrl })).toBe(expectedBin);
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('returns the expected build path for an unbuilt monorepo with only CMakeLists.txt', async () => {
    const tempRoot = await fs.mkdtemp(join(tmpdir(), 'flatten-pdf-unbuilt-'));
    try {
      const expectedBin = join(tempRoot, 'packages', 'pdf-flatten', 'build', 'flatten-pdf');
      const cmakePath = join(tempRoot, 'packages', 'pdf-flatten', 'CMakeLists.txt');
      await fs.mkdir(dirname(cmakePath), { recursive: true });
      await fs.writeFile(cmakePath, 'project(pdf-flatten)\n');

      const fromUrl = pathToFileURL(join(tempRoot, 'apps', 'dtp', 'pdf-gen', 'dist', 'index.js')).href;

      expect(resolveFlattenPdfBin({}, { fromUrl })).toBe(expectedBin);
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('falls back to the cwd ancestor search when the module URL is outside the monorepo', async () => {
    const tempRoot = await fs.mkdtemp(join(tmpdir(), 'flatten-pdf-cwd-repo-'));
    const outsideRoot = await fs.mkdtemp(join(tmpdir(), 'flatten-pdf-cwd-outside-'));
    try {
      const expectedBin = join(tempRoot, 'packages', 'pdf-flatten', 'build', 'flatten-pdf');
      await fs.mkdir(dirname(expectedBin), { recursive: true });
      await fs.writeFile(expectedBin, '');

      const outsideDist = join(outsideRoot, 'dist');
      await fs.mkdir(outsideDist, { recursive: true });
      await fs.writeFile(join(outsideDist, 'app.js'), '');
      const fromUrl = pathToFileURL(join(outsideDist, 'app.js')).href;
      const cwd = join(tempRoot, 'apps', 'cts', 'pdf-gen');

      expect(resolveFlattenPdfBin({}, { fromUrl, cwd })).toBe(expectedBin);
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
      await fs.rm(outsideRoot, { recursive: true, force: true });
    }
  });

  it('gives PDF_FLATTEN_BIN priority and trims surrounding whitespace', async () => {
    const tempRoot = await fs.mkdtemp(join(tmpdir(), 'flatten-pdf-env-priority-'));
    try {
      const expectedBin = join(tempRoot, 'packages', 'pdf-flatten', 'build', 'flatten-pdf');
      await fs.mkdir(dirname(expectedBin), { recursive: true });
      await fs.writeFile(expectedBin, '');
      const fromUrl = pathToFileURL(join(tempRoot, 'apps', 'cts', 'pdf-gen', 'dist', 'app.js')).href;

      expect(resolveFlattenPdfBin({ [FLATTEN_PDF_BIN_ENV]: '   ' }, { fromUrl })).toBe(expectedBin);
      expect(
        resolveFlattenPdfBin({ [FLATTEN_PDF_BIN_ENV]: ' /opt/bin/flatten-pdf ' }, { fromUrl }),
      ).toBe('/opt/bin/flatten-pdf');
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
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

  it('appends --spot-policy when spotColorPolicy is provided', async () => {
    await flattenPdf(inputPath, outputPath, { spotColorPolicy: 'preserve' });
    expect(execMocks.calls[0]?.args).toContain('--spot-policy');
    expect(execMocks.calls[0]?.args).toContain('preserve');

    await flattenPdf(inputPath, outputPath, { spotColorPolicy: 'convert-to-process' });
    expect(execMocks.calls[1]?.args).toContain('--spot-policy');
    expect(execMocks.calls[1]?.args).toContain('convert-to-process');

    await flattenPdf(inputPath, outputPath);
    expect(execMocks.calls[2]?.args).not.toContain('--spot-policy');
  });

  it('appends --clip-bleed-pt only when clipBleedPt is provided and rejects out-of-range values', async () => {
    await flattenPdf(inputPath, outputPath);
    expect(execMocks.calls[0]?.args).not.toContain('--clip-bleed-pt');

    await flattenPdf(inputPath, outputPath, { clipBleedPt: 0.25 });
    const args = execMocks.calls[1]?.args ?? [];
    const idx = args.indexOf('--clip-bleed-pt');
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(args[idx + 1]).toBe('0.25');

    await expect(flattenPdf(inputPath, outputPath, { clipBleedPt: -0.1 })).rejects.toThrow(/clipBleedPt/);
    await expect(flattenPdf(inputPath, outputPath, { clipBleedPt: 5.1 })).rejects.toThrow(/clipBleedPt/);
    await expect(flattenPdf(inputPath, outputPath, { clipBleedPt: Number.NaN })).rejects.toThrow(/clipBleedPt/);
    await expect(flattenPdf(inputPath, outputPath, { clipBleedPt: Number.POSITIVE_INFINITY })).rejects.toThrow(/clipBleedPt/);
  });

  it('writes the ICC profile to a temp file, passes --icc, and deletes it on success', async () => {
    const icc = new Uint8Array([0, 1, 2, 3, 4, 5]);
    await flattenPdf(inputPath, outputPath, { iccProfile: icc });

    const read = execMocks.iccReads[0];
    expect(read).toBeDefined();
    expect(Buffer.from(icc).equals(read?.content as Buffer)).toBe(true);

    const args = execMocks.calls[0]?.args;
    const iccIndex = args?.indexOf('--icc') ?? -1;
    expect(iccIndex).toBeGreaterThanOrEqual(0);
    expect(args?.[iccIndex + 1]).toBe(read?.path);

    await expect(fs.access(read?.path as string)).rejects.toThrow();
  });

  it('deletes the ICC temp file after an exec failure', async () => {
    execMocks.failWith = { message: 'flatten crashed', stderr: 'boom\n' };
    await expect(
      flattenPdf(inputPath, outputPath, { iccProfile: new Uint8Array([9, 8, 7]) }),
    ).rejects.toThrow(/boom/);

    const read = execMocks.iccReads[0];
    expect(read).toBeDefined();
    await expect(fs.access(read?.path as string)).rejects.toThrow();
  });

  it('rejects an empty iccProfile before invoking the binary', async () => {
    await expect(flattenPdf(inputPath, outputPath, { iccProfile: new Uint8Array(0) })).rejects.toThrow(
      /iccProfile/,
    );
    expect(execMocks.calls).toHaveLength(0);
  });

  it('rejects invalid timeoutMs before invoking the binary', async () => {
    await expect(flattenPdf(inputPath, outputPath, { timeoutMs: 0 })).rejects.toThrow(/timeoutMs/);
    await expect(flattenPdf(inputPath, outputPath, { timeoutMs: -1 })).rejects.toThrow(/timeoutMs/);
    await expect(flattenPdf(inputPath, outputPath, { timeoutMs: Number.NaN })).rejects.toThrow(/timeoutMs/);
    await expect(flattenPdf(inputPath, outputPath, { timeoutMs: 1.5 })).rejects.toThrow(/timeoutMs/);
    await expect(flattenPdf(inputPath, outputPath, { timeoutMs: 2_147_483_648 })).rejects.toThrow(/timeoutMs/);
    expect(execMocks.calls).toHaveLength(0);
  });

  it('uses a custom timeoutMs for the execFile timeout', async () => {
    await flattenPdf(inputPath, outputPath, { timeoutMs: 5000 });
    expect(execMocks.calls[0]?.options).toEqual({ ...FLATTEN_EXEC_OPTIONS, timeout: 5000 });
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
