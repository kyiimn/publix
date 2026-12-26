import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hasErrnoCode, isFileValid, quietUnlinkAsync } from './file-utils.js';

const tempDirs: string[] = [];

const makeTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'core-file-utils-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('hasErrnoCode', () => {
  it('returns true only for objects with a string code property', () => {
    expect(hasErrnoCode({ code: 'ENOENT' })).toBe(true);
    expect(hasErrnoCode(Object.assign(new Error('nope'), { code: 'EACCES' }))).toBe(true);
    expect(hasErrnoCode({ code: 42 })).toBe(false);
    expect(hasErrnoCode(null)).toBe(false);
    expect(hasErrnoCode('ENOENT')).toBe(false);
  });
});

describe('isFileValid', () => {
  it('returns true for non-empty files and false for empty or missing files', async () => {
    const dir = await makeTempDir();
    const nonEmpty = join(dir, 'ok.bin');
    const empty = join(dir, 'empty.bin');
    await writeFile(nonEmpty, Buffer.from('hello'));
    await writeFile(empty, Buffer.alloc(0));

    await expect(isFileValid(nonEmpty)).resolves.toBe(true);
    await expect(isFileValid(empty)).resolves.toBe(false);
    await expect(isFileValid(join(dir, 'missing.bin'))).resolves.toBe(false);
  });
});

describe('quietUnlinkAsync', () => {
  it('removes existing files and ignores ENOENT', async () => {
    const dir = await makeTempDir();
    const file = join(dir, 'tmp.bin');
    await writeFile(file, Buffer.from('data'));

    await expect(quietUnlinkAsync(file)).resolves.toBeUndefined();
    await expect(isFileValid(file)).resolves.toBe(false);
    await expect(quietUnlinkAsync(file)).resolves.toBeUndefined();
  });
});
