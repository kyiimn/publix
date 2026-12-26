import { existsSync, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGING_EXEC_OPTIONS } from './image-to-pdf.js';

type ExecFileCall = { command: string; args: string[]; options?: unknown };

const mocks = vi.hoisted(() => ({
  calls: [] as ExecFileCall[],
  rasterDims: '800|600',
  svgDims: '800|600',
  writeOutput: true,
  outputContent: 'PNG',
  execThrow: false,
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const fsp = await import('node:fs/promises');
  const execFile = (): void => {
    throw new Error('callback form not expected in tests');
  };
  (execFile as unknown as Record<symbol, unknown>)[promisify.custom] = async (
    command: string,
    args: string[],
    options?: unknown,
  ): Promise<{ stdout: string; stderr: string }> => {
    mocks.calls.push({ command, args, options });
    if (command === 'magick' && args.includes('%w|%h')) {
      const isSvg = args.some((a) => a.includes('mask.svg'));
      return { stdout: isSvg ? mocks.svgDims : mocks.rasterDims, stderr: '' };
    }
    const gsOutArg = command === 'gs' ? args.find((a) => a.startsWith('-sOutputFile=')) : undefined;
    const output = gsOutArg !== undefined ? gsOutArg.slice('-sOutputFile='.length) : args[args.length - 1];
    if (mocks.execThrow) {
      if (output !== undefined && output.endsWith('.png')) {
        await fsp.writeFile(output, 'partial');
      }
      throw new Error('exec boom');
    }
    if (!mocks.writeOutput) return { stdout: '', stderr: '' };
    if (output !== undefined) await fsp.writeFile(output, mocks.outputContent);
    return { stdout: '', stderr: '' };
  };
  return { execFile };
});

vi.mock('../eps/extract-clip-mask.js', () => ({
  extractClipPathAsSvg: vi.fn(),
  extractMaskChannelAsSvg: vi.fn(),
}));

const { extractClipPathAsSvg, extractMaskChannelAsSvg } = await import('../eps/extract-clip-mask.js');
const { renderMaskedPng } = await import('./masked-png.js');

let outDir: string;

beforeAll(async () => {
  outDir = await fs.mkdtemp(join(tmpdir(), 'masked-png-'));
});

afterAll(async () => {
  await fs.rm(outDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });
  mocks.calls.length = 0;
  mocks.rasterDims = '800|600';
  mocks.svgDims = '800|600';
  mocks.writeOutput = true;
  mocks.outputContent = 'PNG';
  mocks.execThrow = false;
  vi.mocked(extractClipPathAsSvg).mockReset();
  vi.mocked(extractMaskChannelAsSvg).mockReset();
});

describe('renderMaskedPng — skipPathExtraction', () => {
  it('renders EPS through ghostscript with clip/eoclip no-op redefinition via execFile', async () => {
    const out = join(outDir, 'out.png');
    await expect(renderMaskedPng('/in.eps', out, { skipPathExtraction: true })).resolves.toBe(out);
    const gsCall = mocks.calls.find((c) => c.command === 'gs');
    expect(gsCall).toBeDefined();
    expect(gsCall?.args).toContain('-dSAFER');
    expect(gsCall?.args).toContain('-dEPSCrop');
    expect(gsCall?.args).toContain('/clip {} bind def /eoclip {} bind def');
    expect(gsCall?.args).toContain(`-sOutputFile=${out}`);
    expect(gsCall?.args.slice(-2)).toEqual(['-f', '/in.eps']);
    expect(gsCall?.options).toEqual(IMAGING_EXEC_OPTIONS);
  });

  it('renders non-EPS through a plain magick conversion via execFile', async () => {
    const out = join(outDir, 'out.png');
    await renderMaskedPng('/in.tif', out, { skipPathExtraction: true });
    expect(mocks.calls[0]).toEqual({
      command: 'magick',
      args: ['/in.tif[0]', out],
      options: IMAGING_EXEC_OPTIONS,
    });
  });

  it('passes paths with spaces and shell metacharacters literally without shell interpretation', async () => {
    const trickyIn = '/tmp/my photo $(touch pwn);`id`.tif';
    const out = join(outDir, 'out file & name.png');
    await renderMaskedPng(trickyIn, out, { skipPathExtraction: true });
    expect(mocks.calls[0]).toEqual({
      command: 'magick',
      args: [`${trickyIn}[0]`, out],
      options: IMAGING_EXEC_OPTIONS,
    });
  });

  it('throws and deletes 0-byte output when the output file is empty or missing', async () => {
    const out = join(outDir, 'out.png');
    mocks.writeOutput = false;
    await expect(renderMaskedPng('/in.tif', out, { skipPathExtraction: true })).rejects.toThrow('PNG generation failed.');
    expect(existsSync(out)).toBe(false);

    mocks.writeOutput = true;
    mocks.outputContent = '';
    await expect(renderMaskedPng('/in.tif', out, { skipPathExtraction: true })).rejects.toThrow('PNG generation failed.');
    expect(existsSync(out)).toBe(false);
  });
});

describe('renderMaskedPng — clip path and mask channel', () => {
  it('composites a clip path with CopyOpacity and aligns dimensions', async () => {
    const out = join(outDir, 'out.png');
    vi.mocked(extractClipPathAsSvg).mockResolvedValue(join(outDir, 'mask.svg'));
    mocks.rasterDims = '800|600';
    mocks.svgDims = '400|300';
    await expect(renderMaskedPng('/in.eps', out)).resolves.toBe(out);
    expect(extractMaskChannelAsSvg).not.toHaveBeenCalled();
    const composite = mocks.calls.find((c) => c.command === 'magick' && c.args.includes('CopyOpacity'));
    expect(composite).toBeDefined();
    expect(composite?.args).toContain('(');
    expect(composite?.args).toContain(')');
    expect(composite?.args).toContain('400x300!');
    expect(composite?.args).toContain('800x600!');
    expect(composite?.args).toContain('png:compression-level=9');
    expect(composite?.options).toEqual(IMAGING_EXEC_OPTIONS);
  });

  it('skips resize when raster and mask dimensions already match', async () => {
    const out = join(outDir, 'out.png');
    vi.mocked(extractClipPathAsSvg).mockResolvedValue(join(outDir, 'mask.svg'));
    mocks.rasterDims = '800|600';
    mocks.svgDims = '800|600';
    await renderMaskedPng('/in.eps', out);
    expect(extractMaskChannelAsSvg).not.toHaveBeenCalled();
    const composite = mocks.calls.find((c) => c.command === 'magick' && c.args.includes('CopyOpacity'));
    expect(composite).toBeDefined();
    expect(composite?.args).not.toContain('-resize');
  });

  it('falls back to the mask channel when no clip path is found', async () => {
    const out = join(outDir, 'out.png');
    vi.mocked(extractClipPathAsSvg).mockResolvedValue(null);
    vi.mocked(extractMaskChannelAsSvg).mockResolvedValue(join(outDir, 'mask.svg'));
    await renderMaskedPng('/in.eps', out);
    expect(extractMaskChannelAsSvg).toHaveBeenCalledWith('/in.eps');
    expect(mocks.calls.some((c) => c.command === 'magick' && c.args.includes('CopyOpacity'))).toBe(true);
  });

  it('performs a plain conversion when no mask is found', async () => {
    const out = join(outDir, 'out.png');
    vi.mocked(extractClipPathAsSvg).mockResolvedValue(null);
    vi.mocked(extractMaskChannelAsSvg).mockResolvedValue(null);
    await renderMaskedPng('/in.eps', out);
    expect(mocks.calls).toContainEqual({
      command: 'magick',
      args: ['/in.eps[0]', out],
      options: IMAGING_EXEC_OPTIONS,
    });
  });

  it('throws and deletes 0-byte output when the masked output is not produced', async () => {
    const out = join(outDir, 'out.png');
    vi.mocked(extractClipPathAsSvg).mockResolvedValue(join(outDir, 'mask.svg'));
    mocks.writeOutput = true;
    mocks.outputContent = '';
    await expect(renderMaskedPng('/in.eps', out)).rejects.toThrow('PNG generation failed.');
    expect(existsSync(out)).toBe(false);
  });

  it('skips resize when identify %w|%h stdout is invalid, non-numeric, zero, or negative', async () => {
    const out = join(outDir, 'out.png');
    vi.mocked(extractClipPathAsSvg).mockResolvedValue(join(outDir, 'mask.svg'));
    for (const badDims of ['not-a-number|abc', '0|0', '-100|200', '400|-10']) {
      mocks.calls.length = 0;
      mocks.rasterDims = badDims;
      mocks.svgDims = '400|300';
      await expect(renderMaskedPng('/in.eps', out)).resolves.toBe(out);
      const composite = mocks.calls.find((c) => c.command === 'magick' && c.args.includes('CopyOpacity'));
      expect(composite).toBeDefined();
      expect(composite?.args).not.toContain('-resize');
    }
  });

  it('propagates exec errors and deletes temp SVG and partial output on failure', async () => {
    const out = join(outDir, 'out.png');
    const maskPath = join(outDir, 'mask.svg');

    // Success cleans up temp SVG.
    await fs.writeFile(maskPath, '<svg/>');
    vi.mocked(extractClipPathAsSvg).mockResolvedValue(maskPath);
    await expect(renderMaskedPng('/in.eps', out)).resolves.toBe(out);
    expect(existsSync(maskPath)).toBe(false);

    // Failure propagates exec error and cleans up temp SVG and partial output.
    await fs.writeFile(maskPath, '<svg/>');
    vi.mocked(extractClipPathAsSvg).mockResolvedValue(maskPath);
    mocks.execThrow = true;
    await expect(renderMaskedPng('/in.eps', out)).rejects.toThrow('exec boom');
    expect(existsSync(maskPath)).toBe(false);
    expect(existsSync(out)).toBe(false);

    // skipPathExtraction also propagates exec error and cleans up partial output.
    await expect(renderMaskedPng('/in.tif', out, { skipPathExtraction: true })).rejects.toThrow('exec boom');
    expect(existsSync(out)).toBe(false);
  });
});
