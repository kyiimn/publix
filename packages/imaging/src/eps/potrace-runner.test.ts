import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGING_EXEC_OPTIONS } from '../image/image-to-pdf.js';

type ExecFileCall = { command: string; args: string[]; options?: unknown };

const execMocks = vi.hoisted(() => ({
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
    execMocks.calls.push({ command, args, options });
    return execMocks.impl(command, args, options);
  };
  return { execFile };
});

vi.mock('potrace-wasm', () => ({
  tracePbm: vi.fn(),
}));

const { tracePbm } = await import('potrace-wasm');
const { resolvePotraceBackend, tracePbmToSvg, POTRACE_BACKEND_ENV } = await import('./potrace-runner.js');

const ORIGINAL = process.env[POTRACE_BACKEND_ENV];

afterAll(() => {
  if (ORIGINAL === undefined) {
    delete process.env[POTRACE_BACKEND_ENV];
  } else {
    process.env[POTRACE_BACKEND_ENV] = ORIGINAL;
  }
});

beforeEach(() => {
  execMocks.calls.length = 0;
  execMocks.impl = async () => ({ stdout: '', stderr: '' });
  delete process.env[POTRACE_BACKEND_ENV];
  vi.mocked(tracePbm).mockReset();
});

describe('resolvePotraceBackend', () => {
  it('defaults to wasm when unset or empty', () => {
    expect(resolvePotraceBackend()).toBe('wasm');

    process.env[POTRACE_BACKEND_ENV] = '';
    expect(resolvePotraceBackend()).toBe('wasm');
  });

  it('returns the configured backend for cli and wasm', () => {
    process.env[POTRACE_BACKEND_ENV] = 'cli';
    expect(resolvePotraceBackend()).toBe('cli');

    process.env[POTRACE_BACKEND_ENV] = 'wasm';
    expect(resolvePotraceBackend()).toBe('wasm');
  });

  it('falls back to wasm for unknown values', () => {
    process.env[POTRACE_BACKEND_ENV] = 'bogus';
    expect(resolvePotraceBackend()).toBe('wasm');
  });
});

describe('tracePbmToSvg', () => {
  it('cli backend executes potrace via execFile with timeout and maxBuffer', async () => {
    process.env[POTRACE_BACKEND_ENV] = 'cli';
    await expect(tracePbmToSvg('/in.pbm', '/out.svg')).resolves.toBeUndefined();
    expect(execMocks.calls).toEqual([
      {
        command: 'potrace',
        args: ['/in.pbm', '-s', '-o', '/out.svg'],
        options: IMAGING_EXEC_OPTIONS,
      },
    ]);
  });

  it('cli backend passes paths with spaces and shell metacharacters as literal argv elements', async () => {
    process.env[POTRACE_BACKEND_ENV] = 'cli';
    const trickyIn = '/tmp/mask $(touch pwn);`id`.pbm';
    const trickyOut = '/tmp/out file & name.svg';
    await expect(tracePbmToSvg(trickyIn, trickyOut)).resolves.toBeUndefined();
    expect(execMocks.calls).toEqual([
      {
        command: 'potrace',
        args: [trickyIn, '-s', '-o', trickyOut],
        options: IMAGING_EXEC_OPTIONS,
      },
    ]);
  });

  it('cli backend rejects stdin sentinel and control characters before invoking potrace', async () => {
    process.env[POTRACE_BACKEND_ENV] = 'cli';
    await expect(tracePbmToSvg('-', '/out.svg')).rejects.toThrow('stdin');
    await expect(tracePbmToSvg('/in\0.pbm', '/out.svg')).rejects.toThrow('control characters');
    expect(execMocks.calls).toHaveLength(0);
  });

  it('cli backend propagates failures', async () => {
    process.env[POTRACE_BACKEND_ENV] = 'cli';
    execMocks.impl = async () => {
      throw new Error('potrace crashed');
    };
    await expect(tracePbmToSvg('/in.pbm', '/out.svg')).rejects.toThrow('potrace crashed');
  });

  it('wasm backend reads the PBM buffer and writes the traced SVG', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'potrace-runner-'));
    try {
      const pbm = join(dir, 'in.pbm');
      const svg = join(dir, 'out.svg');
      const pbmContent = 'P1\n1 1\n0\n';
      await fs.writeFile(pbm, pbmContent);

      vi.mocked(tracePbm).mockResolvedValue('<svg><path/></svg>');
      await tracePbmToSvg(pbm, svg);

      expect(tracePbm).toHaveBeenCalledTimes(1);
      const arg = vi.mocked(tracePbm).mock.calls[0]?.[0];
      expect(Buffer.isBuffer(arg)).toBe(true);
      if (!Buffer.isBuffer(arg)) throw new Error('Expected tracePbm argument to be a Buffer');
      expect(arg.equals(Buffer.from(pbmContent, 'utf-8'))).toBe(true);
      expect(await fs.readFile(svg, 'utf-8')).toBe('<svg><path/></svg>');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('wasm backend propagates tracePbm rejections', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'potrace-runner-err-'));
    try {
      const pbm = join(dir, 'in.pbm');
      const svg = join(dir, 'out.svg');
      await fs.writeFile(pbm, 'P1\n1 1\n0\n');
      vi.mocked(tracePbm).mockRejectedValueOnce(new Error('wasm boom'));
      await expect(tracePbmToSvg(pbm, svg)).rejects.toThrow('wasm boom');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('wasm backend propagates read failures', async () => {
    process.env[POTRACE_BACKEND_ENV] = 'wasm';
    await expect(tracePbmToSvg('/nonexistent/in.pbm', '/out.svg')).rejects.toThrow();
  });
});
