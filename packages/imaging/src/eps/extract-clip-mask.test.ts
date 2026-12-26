import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGING_EXEC_OPTIONS } from '../image/image-to-pdf.js';

type ExecFileCall = { command: string; args: string[]; options?: unknown };

const mocks = vi.hoisted(() => ({
  calls: [] as ExecFileCall[],
  cfg: {
    bimStdout: '',
    bimThrow: false,
    colorspace: 'RGB',
    colorspaceThrow: false,
    separateThrow: false,
    inkscapeThrow: false,
    inkscapeSvg: '',
    channelCount: 0,
  },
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
    const cfg = mocks.cfg;
    if (command === 'magick' && args.includes('%[8BIM:1999,2998]')) {
      if (cfg.bimThrow) throw new Error('magick 8BIM failed');
      return { stdout: cfg.bimStdout, stderr: '' };
    }
    if (command === 'inkscape') {
      const destArg = args.find((a) => a.startsWith('--export-filename='));
      const dest = destArg?.slice('--export-filename='.length);
      if (cfg.inkscapeThrow) {
        if (dest !== undefined) await fsp.writeFile(dest, 'partial-svg');
        throw new Error('inkscape failed');
      }
      if (dest !== undefined) await fsp.writeFile(dest, cfg.inkscapeSvg);
      return { stdout: '', stderr: '' };
    }
    if (command === 'magick' && args.includes('%[colorspace]')) {
      if (cfg.colorspaceThrow) throw new Error('colorspace failed');
      return { stdout: cfg.colorspace, stderr: '' };
    }
    if (command === 'magick' && args.includes('-separate')) {
      if (cfg.separateThrow) throw new Error('separate failed');
      const pattern = args.find((a) => a.endsWith('ch_%d.pbm'));
      if (pattern !== undefined) {
        for (let i = 0; i < cfg.channelCount; i += 1) {
          await fsp.writeFile(pattern.replace('%d', String(i)), 'P4\n1 1\n');
        }
      }
      return { stdout: '', stderr: '' };
    }
    return { stdout: '', stderr: '' };
  };
  return { execFile };
});

vi.mock('./potrace-runner.js', () => ({
  tracePbmToSvg: vi.fn(),
}));

const { tracePbmToSvg } = await import('./potrace-runner.js');
const { extractClipPathAsSvg, extractMaskChannelAsSvg } = await import('./extract-clip-mask.js');

let tempDir: string;
let sourceFile: string;
const ORIGINAL_TEMP_DIR = process.env['PUBLIX_TEMP_DIR'];

beforeAll(async () => {
  tempDir = await fs.mkdtemp(join(tmpdir(), 'extract-clip-mask-'));
  process.env['PUBLIX_TEMP_DIR'] = tempDir;
  sourceFile = join(tempDir, 'source.eps');
  await fs.writeFile(sourceFile, '%!PS');
});

afterAll(async () => {
  if (ORIGINAL_TEMP_DIR === undefined) {
    delete process.env['PUBLIX_TEMP_DIR'];
  } else {
    process.env['PUBLIX_TEMP_DIR'] = ORIGINAL_TEMP_DIR;
  }
  await fs.rm(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  mocks.calls.length = 0;
  mocks.cfg.bimStdout = '';
  mocks.cfg.bimThrow = false;
  mocks.cfg.colorspace = 'RGB';
  mocks.cfg.colorspaceThrow = false;
  mocks.cfg.separateThrow = false;
  mocks.cfg.inkscapeThrow = false;
  mocks.cfg.inkscapeSvg = '';
  mocks.cfg.channelCount = 0;
  vi.mocked(tracePbmToSvg).mockReset();
  const entries = await fs.readdir(tempDir);
  await Promise.all(
    entries
      .filter((name) => name.startsWith('clipping_path_') || name.startsWith('mask_channel_'))
      .map((name) => fs.rm(join(tempDir, name), { force: true })),
  );
});

describe('extractClipPathAsSvg', () => {
  it('returns the 8BIM SVG directly when identify yields a path', async () => {
    mocks.cfg.bimStdout = '<svg><path d="M0 0"/></svg>';
    const result = await extractClipPathAsSvg(sourceFile);
    expect(result).not.toBeNull();
    if (result === null) throw new Error('Expected SVG path');
    try {
      expect(result).toContain('.svg');
      expect(await fs.readFile(result, 'utf-8')).toContain('<path d="M0 0"');
      const bimCall = mocks.calls.find((c) => c.command === 'magick' && c.args.includes('%[8BIM:1999,2998]'));
      expect(bimCall).toEqual({
        command: 'magick',
        args: ['identify', '-quiet', '-format', '%[8BIM:1999,2998]', `${sourceFile}[0]`],
        options: { timeout: IMAGING_EXEC_OPTIONS.timeout, maxBuffer: 64 * 1024 * 1024 },
      });
    } finally {
      await fs.rm(result, { force: true });
    }
  });

  it('passes paths with spaces and shell metacharacters literally to magick and inkscape', async () => {
    const trickySource = join(tempDir, 'art $(touch pwn);`id`.eps');
    await fs.writeFile(trickySource, '%!PS');
    mocks.cfg.bimStdout = '';
    mocks.cfg.inkscapeSvg = '<svg><path d="M0 0"/></svg>';
    const result = await extractClipPathAsSvg(trickySource);
    expect(result).not.toBeNull();
    if (result === null) throw new Error('Expected SVG path');
    try {
      const bimCall = mocks.calls.find((c) => c.command === 'magick');
      expect(bimCall?.args[4]).toBe(`${trickySource}[0]`);
      const inkCall = mocks.calls.find((c) => c.command === 'inkscape');
      expect(inkCall?.args[0]).toBe(trickySource);
      expect(inkCall?.options).toEqual(IMAGING_EXEC_OPTIONS);
    } finally {
      await fs.rm(result, { force: true });
      await fs.rm(trickySource, { force: true });
    }
  });

  it('falls back to Inkscape and strips decorative attributes', async () => {
    mocks.cfg.bimStdout = '';
    mocks.cfg.inkscapeSvg = '<svg><path d="M0 0" style="fill:none" fill="#000" stroke="#000"/></svg>';
    const result = await extractClipPathAsSvg(sourceFile);
    expect(result).not.toBeNull();
    if (result === null) throw new Error('Expected SVG path');
    try {
      const content = await fs.readFile(result, 'utf-8');
      expect(content).toContain('<path d="M0 0"');
      expect(content).not.toContain('style=');
      expect(content).not.toContain('fill=');
      expect(content).not.toContain('stroke=');
      const inkCall = mocks.calls.find((c) => c.command === 'inkscape');
      expect(inkCall?.args).toEqual([
        sourceFile,
        '--export-type=svg',
        '--export-plain-svg',
        `--export-filename=${result}`,
      ]);
      expect(inkCall?.options).toEqual(IMAGING_EXEC_OPTIONS);
    } finally {
      await fs.rm(result, { force: true });
    }
  });

  it('falls back to Inkscape when 8BIM identify throws', async () => {
    mocks.cfg.bimThrow = true;
    mocks.cfg.inkscapeSvg = '<svg><path d="M0 0"/></svg>';
    const result = await extractClipPathAsSvg(sourceFile);
    expect(result).not.toBeNull();
    if (result === null) throw new Error('Expected SVG path');
    try {
      expect(await fs.readFile(result, 'utf-8')).toContain('<path d="M0 0"');
      expect(mocks.calls.some((c) => c.command === 'inkscape')).toBe(true);
    } finally {
      await fs.rm(result, { force: true });
    }
  });

  it('skips Inkscape for non-vector source files', async () => {
    const raster = join(tempDir, 'source.tif');
    await fs.writeFile(raster, 'fake');
    mocks.cfg.bimStdout = '';
    await expect(extractClipPathAsSvg(raster)).resolves.toBeNull();
    expect(mocks.calls.some((c) => c.command === 'inkscape')).toBe(false);
  });

  it('8bim-only strategy skips the Inkscape fallback', async () => {
    mocks.cfg.bimStdout = '';
    await expect(extractClipPathAsSvg(sourceFile, '8bim-only')).resolves.toBeNull();
    expect(mocks.calls.some((c) => c.command === 'inkscape')).toBe(false);
  });

  it('rejects Inkscape output with more than 100 polygon/polyline primitives', async () => {
    mocks.cfg.bimStdout = '';
    mocks.cfg.inkscapeSvg = `<svg>${'<polygon points="0,0 1,0 1,1"/>'.repeat(60)}${'<polyline points="0,0 1,1"/>'.repeat(41)}</svg>`;
    await expect(extractClipPathAsSvg(sourceFile)).resolves.toBeNull();
  });

  it('rejects Inkscape output without vector paths', async () => {
    mocks.cfg.bimStdout = '';
    mocks.cfg.inkscapeSvg = '<svg><rect width="1" height="1"/></svg>';
    await expect(extractClipPathAsSvg(sourceFile)).resolves.toBeNull();
  });

  it('rejects Inkscape output with too many paths', async () => {
    mocks.cfg.bimStdout = '';
    mocks.cfg.inkscapeSvg = `<svg>${'<path/>'.repeat(101)}</svg>`;
    await expect(extractClipPathAsSvg(sourceFile)).resolves.toBeNull();
  });

  it('returns null and cleans up destSvgPath when Inkscape conversion fails', async () => {
    mocks.cfg.bimStdout = '';
    mocks.cfg.inkscapeThrow = true;
    await expect(extractClipPathAsSvg(sourceFile)).resolves.toBeNull();
    const inkCall = mocks.calls.find((c) => c.command === 'inkscape');
    const destArg = inkCall?.args.find((a) => a.startsWith('--export-filename='));
    expect(destArg).toBeDefined();
    const destPath = destArg?.slice('--export-filename='.length) ?? '';
    await expect(fs.access(destPath)).rejects.toThrow();
    const leftovers = (await fs.readdir(tempDir)).filter((name) => name.startsWith('clipping_path_'));
    expect(leftovers).toEqual([]);
  });

  it('returns null when the source file does not exist', async () => {
    await expect(extractClipPathAsSvg(join(tempDir, 'missing.eps'))).resolves.toBeNull();
  });
});

describe('extractMaskChannelAsSvg', () => {
  it('traces the 5th CMYK channel as the mask', async () => {
    mocks.cfg.colorspace = 'CMYK';
    mocks.cfg.channelCount = 5;
    vi.mocked(tracePbmToSvg).mockImplementation(async (_pbm, dest) => {
      await fs.writeFile(dest, '<svg><path/></svg>');
    });
    const result = await extractMaskChannelAsSvg(sourceFile);
    expect(result).not.toBeNull();
    if (result === null) throw new Error('Expected SVG path');
    try {
      const prepCall = mocks.calls.find(
        (c) =>
          c.command === 'magick'
          && c.args.some((a) => a.endsWith('ch_4.pbm'))
          && c.args.includes('-threshold')
          && c.args.includes('50%')
          && c.args.includes('-negate')
          && c.args.some((a) => a.endsWith('processed_mask.pbm')),
      );
      expect(prepCall).toBeDefined();
      expect(prepCall?.options).toEqual(IMAGING_EXEC_OPTIONS);
      expect(vi.mocked(tracePbmToSvg)).toHaveBeenCalledWith(
        expect.stringContaining('processed_mask.pbm'),
        expect.any(String),
      );
    } finally {
      await fs.rm(result, { force: true });
    }
  });

  it('returns null when CMYK has no extra channel', async () => {
    mocks.cfg.colorspace = 'CMYK';
    mocks.cfg.channelCount = 4;
    await expect(extractMaskChannelAsSvg(sourceFile)).resolves.toBeNull();
  });

  it('returns null when RGB has no extra channel', async () => {
    mocks.cfg.colorspace = 'RGB';
    mocks.cfg.channelCount = 3;
    await expect(extractMaskChannelAsSvg(sourceFile)).resolves.toBeNull();
  });

  it('returns null when grayscale has no extra channel', async () => {
    mocks.cfg.colorspace = 'GRAY';
    mocks.cfg.channelCount = 1;
    await expect(extractMaskChannelAsSvg(sourceFile)).resolves.toBeNull();
  });

  it('returns null when colorspace identification fails', async () => {
    mocks.cfg.colorspaceThrow = true;
    await expect(extractMaskChannelAsSvg(sourceFile)).resolves.toBeNull();
  });

  it('returns null when channel separation fails', async () => {
    mocks.cfg.colorspace = 'CMYK';
    mocks.cfg.separateThrow = true;
    await expect(extractMaskChannelAsSvg(sourceFile)).resolves.toBeNull();
  });
});
