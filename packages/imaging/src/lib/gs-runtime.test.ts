import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  exec: vi.fn<
    (
      command: string,
      args: string[],
      options?: unknown,
    ) => Promise<{ stdout: string; stderr: string }>
  >(),
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const execFile = (() => {
    throw new Error('callback execFile not expected');
  }) as unknown as Record<PropertyKey, unknown>;
  execFile[promisify.custom] = (command: string, args: string[], options?: unknown) =>
    mocks.exec(command, args, options);
  return { execFile };
});

import {
  GS_VERSION_UNSUPPORTED_CODE,
  MIN_PDFX_GS_VERSION,
  assertSupportedPdfxGsVersion,
  detectGsVersion,
  isGsVersionAtLeast,
  parseGsVersion,
  resetGsVersionCache,
  resolveGsBin,
} from './gs-runtime.js';

const originalGsBin = process.env.GS_BIN;

describe('parseGsVersion', () => {
  it.each([
    ['10.00.0\n', { major: 10, minor: 0, patch: 0, raw: '10.00.0' }],
    ['10.08.1', { major: 10, minor: 8, patch: 1, raw: '10.08.1' }],
    ['9.56.1', { major: 9, minor: 56, patch: 1, raw: '9.56.1' }],
    ['10.2', { major: 10, minor: 2, patch: 0, raw: '10.2' }],
  ] as const)('parses %j', (output, expected) => {
    expect(parseGsVersion(output)).toEqual(expected);
  });

  it('returns null for empty or invalid output', () => {
    expect(parseGsVersion('')).toBeNull();
    expect(parseGsVersion('invalid')).toBeNull();
  });
});

describe('isGsVersionAtLeast', () => {
  it.each([
    [{ major: 10, minor: 0, patch: 0 }, false],
    [{ major: 9, minor: 56, patch: 1 }, false],
    [{ major: 10, minor: 2, patch: 0 }, true],
    [{ major: 10, minor: 8, patch: 1 }, true],
    [{ major: 11, minor: 0, patch: 0 }, true],
  ] as const)('compares %j against minimum 10.02.0', (version, expected) => {
    expect(isGsVersionAtLeast(version, MIN_PDFX_GS_VERSION)).toBe(expected);
  });
});

describe('resolveGsBin', () => {
  afterEach(() => {
    if (originalGsBin === undefined) delete process.env.GS_BIN;
    else process.env.GS_BIN = originalGsBin;
  });

  it('defaults to gs for unset or blank GS_BIN and honors configured paths', () => {
    delete process.env.GS_BIN;
    expect(resolveGsBin()).toBe('gs');
    process.env.GS_BIN = '   ';
    expect(resolveGsBin()).toBe('gs');
    process.env.GS_BIN = '/opt/gs-10.08/bin/gs';
    expect(resolveGsBin()).toBe('/opt/gs-10.08/bin/gs');
  });
});

describe('assertSupportedPdfxGsVersion', () => {
  beforeEach(() => {
    resetGsVersionCache();
    mocks.exec.mockReset();
  });

  it('rejects Ghostscript 10.00.0 with R-ARTWORK-GS-VERSION-UNSUPPORTED', async () => {
    mocks.exec.mockResolvedValueOnce({ stdout: '10.00.0\n', stderr: '' });
    await expect(assertSupportedPdfxGsVersion('/fake/gs')).rejects.toThrow(
      GS_VERSION_UNSUPPORTED_CODE,
    );
  });

  it('rejects unparseable version output with R-ARTWORK-GS-VERSION-UNSUPPORTED', async () => {
    mocks.exec.mockResolvedValueOnce({ stdout: '', stderr: '' });
    await expect(assertSupportedPdfxGsVersion('/fake/gs')).rejects.toThrow(
      GS_VERSION_UNSUPPORTED_CODE,
    );
  });

  it('accepts 10.08.1 and caches the version probe for the same binary', async () => {
    mocks.exec.mockResolvedValue({ stdout: '10.08.1\n', stderr: '' });
    const first = await assertSupportedPdfxGsVersion('/fake/gs');
    const second = await assertSupportedPdfxGsVersion('/fake/gs');
    expect(first).toEqual({ major: 10, minor: 8, patch: 1, raw: '10.08.1' });
    expect(second).toEqual(first);
    expect(mocks.exec).toHaveBeenCalledTimes(1);
    expect(mocks.exec).toHaveBeenCalledWith(
      '/fake/gs',
      ['--version'],
      expect.objectContaining({ timeout: expect.any(Number), maxBuffer: expect.any(Number) }),
    );
  });

  it('does not cache execution failures and retries on the next call', async () => {
    mocks.exec.mockRejectedValueOnce(new Error('ENOENT'));
    await expect(assertSupportedPdfxGsVersion('/fake/gs')).rejects.toThrow('ENOENT');
    mocks.exec.mockResolvedValueOnce({ stdout: '10.08.1\n', stderr: '' });
    const retried = await assertSupportedPdfxGsVersion('/fake/gs');
    expect(retried.major).toBe(10);
    expect(mocks.exec).toHaveBeenCalledTimes(2);
  });
});

describe('detectGsVersion', () => {
  beforeEach(() => {
    resetGsVersionCache();
    mocks.exec.mockReset();
  });

  it('returns null when version output is unparseable', async () => {
    mocks.exec.mockResolvedValueOnce({ stdout: 'not-a-version', stderr: '' });
    await expect(detectGsVersion('/fake/gs')).resolves.toBeNull();
  });
});
