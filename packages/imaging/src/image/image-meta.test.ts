import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGING_EXEC_OPTIONS } from './image-to-pdf.js';

type ExecFileCall = { command: string; args: string[]; options?: unknown };

const mocks = vi.hoisted(() => ({
  calls: [] as ExecFileCall[],
  impl: async (
    _command: string,
    _args: string[],
    _options?: unknown,
  ): Promise<{ stdout: string; stderr: string }> => ({ stdout: '', stderr: '' }),
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const execFile = (): void => {
    throw new Error('callback form not expected in tests');
  };
  (execFile as unknown as Record<symbol, unknown>)[promisify.custom] = async (
    command: string,
    args: string[],
    options?: unknown,
  ): Promise<{ stdout: string; stderr: string }> => {
    mocks.calls.push({ command, args, options });
    return mocks.impl(command, args, options);
  };
  return { execFile };
});

const { getImageMeta } = await import('./image-meta.js');

beforeEach(() => {
  mocks.calls.length = 0;
  mocks.impl = async () => ({ stdout: '', stderr: '' });
});

describe('getImageMeta', () => {
  it('parses width, height and dpi from pipe-delimited output via execFile', async () => {
    mocks.impl = async () => ({ stdout: '847|448|300', stderr: '' });
    await expect(getImageMeta('/in.eps')).resolves.toEqual({ width: 847, height: 448, dpi: 300 });
    expect(mocks.calls).toEqual([
      {
        command: 'magick',
        args: ['identify', '-format', '%w|%h|%x', '/in.eps[0]'],
        options: IMAGING_EXEC_OPTIONS,
      },
    ]);
  });

  it('passes paths with spaces and shell metacharacters literally without shell interpretation', async () => {
    const trickyPath = '/tmp/my photo $(touch pwn);`id`.eps';
    mocks.impl = async () => ({ stdout: '640|480|150', stderr: '' });
    await expect(getImageMeta(trickyPath)).resolves.toEqual({ width: 640, height: 480, dpi: 150 });
    expect(mocks.calls[0]).toEqual({
      command: 'magick',
      args: ['identify', '-format', '%w|%h|%x', `${trickyPath}[0]`],
      options: IMAGING_EXEC_OPTIONS,
    });
  });

  it('converts centimeter resolution to dpi', async () => {
    mocks.impl = async () => ({ stdout: '847|448|118.11centimeter', stderr: '' });
    await expect(getImageMeta('/in.eps')).resolves.toEqual({ width: 847, height: 448, dpi: 300 });
  });

  it('falls back to 72 dpi when resolution is missing or non-positive', async () => {
    mocks.impl = async () => ({ stdout: '100|200|', stderr: '' });
    await expect(getImageMeta('/in.eps')).resolves.toEqual({ width: 100, height: 200, dpi: 72 });

    mocks.impl = async () => ({ stdout: '100|200|0', stderr: '' });
    await expect(getImageMeta('/in.eps')).resolves.toEqual({ width: 100, height: 200, dpi: 72 });

    mocks.impl = async () => ({ stdout: '100|200|-5', stderr: '' });
    await expect(getImageMeta('/in.eps')).resolves.toEqual({ width: 100, height: 200, dpi: 72 });
  });

  it('treats a missing dpi part as 72', async () => {
    mocks.impl = async () => ({ stdout: '847|448', stderr: '' });
    await expect(getImageMeta('/in.eps')).resolves.toEqual({ width: 847, height: 448, dpi: 72 });
  });

  it('returns safe defaults when identify fails', async () => {
    mocks.impl = async () => {
      throw new Error('magick failed');
    };
    await expect(getImageMeta('/in.eps')).resolves.toEqual({ width: 0, height: 0, dpi: 72 });
  });

  it('returns safe defaults without spawning when path contains control chars or brackets', async () => {
    await expect(getImageMeta('/in\0bad.eps')).resolves.toEqual({ width: 0, height: 0, dpi: 72 });
    await expect(getImageMeta('/in[0].eps')).resolves.toEqual({ width: 0, height: 0, dpi: 72 });
    expect(mocks.calls).toHaveLength(0);
  });
});
