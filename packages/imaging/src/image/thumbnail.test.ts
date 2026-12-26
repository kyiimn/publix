import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGING_EXEC_OPTIONS } from './image-to-pdf.js';

type ExecFileCall = { command: string; args: readonly string[]; options: unknown };

const mocks = vi.hoisted(() => ({
  calls: [] as ExecFileCall[],
  impl: async (_cmd: string, _args: readonly string[], _opts?: unknown): Promise<{ stdout: string; stderr: string }> => ({ stdout: '', stderr: '' }),
  isFileValid: vi.fn(async (_p: string): Promise<boolean> => true),
  quietUnlinkAsync: vi.fn(async (_p: string): Promise<void> => undefined),
}));

vi.mock('@publix/core', async () => {
  const actual = await vi.importActual<typeof import('@publix/core')>('@publix/core');
  return {
    ...actual,
    isFileValid: mocks.isFileValid,
    quietUnlinkAsync: mocks.quietUnlinkAsync,
  };
});

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const execFile = (): void => {
    throw new Error('callback form not expected in tests');
  };
  const execFileCustom = async (cmd: string, args: readonly string[], opts?: unknown): Promise<{ stdout: string; stderr: string }> => {
    mocks.calls.push({ command: cmd, args, options: opts });
    return mocks.impl(cmd, args, opts);
  };
  (execFile as unknown as Record<symbol, unknown>)[promisify.custom] = execFileCustom;
  return { execFile };
});

const { generateThumbnail } = await import('./thumbnail.js');

beforeEach(() => {
  mocks.calls.length = 0;
  mocks.impl = async () => ({ stdout: '', stderr: '' });
  mocks.isFileValid.mockReset();
  mocks.isFileValid.mockResolvedValue(true);
  mocks.quietUnlinkAsync.mockReset();
  mocks.quietUnlinkAsync.mockResolvedValue(undefined);
});

describe('generateThumbnail', () => {
  it('builds a magick resize argv with the default max dimension and returns the output path', async () => {
    await expect(generateThumbnail('/in.png', '/out.png')).resolves.toBe('/out.png');
    expect(mocks.calls[0]).toEqual({
      command: 'magick',
      args: ['/in.png', '-resize', '512x512>', '/out.png'],
      options: IMAGING_EXEC_OPTIONS,
    });
  });

  it('honours a custom max dimension', async () => {
    await generateThumbnail('/in.png', '/out.png', 256);
    expect(mocks.calls[0]?.args).toEqual(['/in.png', '-resize', '256x256>', '/out.png']);
  });

  it('propagates ImageMagick failures', async () => {
    mocks.impl = async () => {
      throw new Error('magick failed');
    };
    await expect(generateThumbnail('/in.png', '/out.png')).rejects.toThrow('magick failed');
  });

  it('passes paths with spaces and shell metacharacters literally', async () => {
    const trickyIn = '/my dir $(id)/in `file`.png';
    const trickyOut = '/my dir/out & file.png';
    await generateThumbnail(trickyIn, trickyOut, 128);
    expect(mocks.calls[0]?.args).toEqual([trickyIn, '-resize', '128x128>', trickyOut]);
  });

  it('rejects non-positive or non-integer maxDimension values', async () => {
    await expect(generateThumbnail('/in.png', '/out.png', 0)).rejects.toThrow('maxDimension');
    await expect(generateThumbnail('/in.png', '/out.png', -1)).rejects.toThrow('maxDimension');
    await expect(generateThumbnail('/in.png', '/out.png', Number.NaN)).rejects.toThrow('maxDimension');
    await expect(generateThumbnail('/in.png', '/out.png', 12.5)).rejects.toThrow('maxDimension');
    expect(mocks.calls).toHaveLength(0);
  });

  it('rejects output paths containing percent format specifiers', async () => {
    await expect(generateThumbnail('/in.png', '/out_%d.png')).rejects.toThrow('%');
    expect(mocks.calls).toHaveLength(0);
  });

  it('rejects paths containing control characters', async () => {
    await expect(generateThumbnail('/bad\nin.png', '/out.png')).rejects.toThrow();
    expect(mocks.calls).toHaveLength(0);
  });

  it('throws and cleans up when magick leaves a missing or empty output file', async () => {
    mocks.isFileValid.mockResolvedValue(false);
    await expect(generateThumbnail('/in.png', '/out.png')).rejects.toThrow('missing or empty output');
    expect(mocks.quietUnlinkAsync).toHaveBeenCalledWith('/out.png');
  });
});
