import { access, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { runWithTempIccFile } from './icc-temp-file.js';

const fileExists = async (filePath: string): Promise<boolean> => {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
};

describe('runWithTempIccFile', () => {
  it('writes the ICC bytes, returns the callback value, and removes the file', async () => {
    const bytes = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
    let tempPath = '';
    const result = await runWithTempIccFile(bytes, async (iccPath) => {
      tempPath = iccPath;
      expect(iccPath.endsWith('.icc')).toBe(true);
      expect(new Uint8Array(await readFile(iccPath))).toEqual(bytes);
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(await fileExists(tempPath)).toBe(false);
  });

  it('removes the temp file even when the callback rejects', async () => {
    let tempPath = '';
    await expect(
      runWithTempIccFile(new Uint8Array([9, 8, 7]), async (iccPath) => {
        tempPath = iccPath;
        expect(await fileExists(tempPath)).toBe(true);
        throw new Error('callback failed');
      }),
    ).rejects.toThrow('callback failed');
    expect(await fileExists(tempPath)).toBe(false);
  });
});
