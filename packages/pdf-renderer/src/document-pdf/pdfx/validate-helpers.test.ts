import { encodePdfSpotName } from '@publix/imaging';
import { encodePdfName } from './stamp-helpers.js';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { formatClassicXrefEntry, FREE_XREF_ENTRY, readClassicXrefStreaming } from '../classic-xref-reader.js';
import { createStreamingPdfReader } from './validate-helpers.js';

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const buildPdfWithNonZeroGeneration = (): { bytes: Buffer; offset10: number } => {
  const header = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
  const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Extra 10 2 R >>\nendobj\n';
  const obj2 = '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n';
  const obj10 = '10 2 obj\n<< /Hello 42 >>\nendobj\n';
  const off1 = Buffer.byteLength(header, 'latin1');
  const off2 = off1 + Buffer.byteLength(obj1, 'latin1');
  const off10 = off2 + Buffer.byteLength(obj2, 'latin1');
  const xrefStart = off10 + Buffer.byteLength(obj10, 'latin1');
  const off10Field = String(off10).padStart(10, '0');
  const xref = `xref\n0 3\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(off1)}${formatClassicXrefEntry(off2)}10 1\n${off10Field} 00002 n \ntrailer\n<< /Size 11 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return {
    bytes: Buffer.from(`${header}${obj1}${obj2}${obj10}${xref}`, 'latin1'),
    offset10: off10,
  };
};

describe('validate-helpers — non-zero generation indirect references (WP-09)', () => {
  it('resolves 10 2 R from a gen-2 xref entry and returns dangling for generation mismatches', async () => {
    const { bytes, offset10 } = buildPdfWithNonZeroGeneration();
    const dir = await mkdtemp(join(tmpdir(), 'validate-helpers-gen-'));
    tempDirs.push(dir);
    const filePath = join(dir, 'gen2.pdf');
    await writeFile(filePath, bytes);

    const handle = await open(filePath, 'r');
    try {
      await expect(readClassicXrefStreaming(handle)).rejects.toThrow('Non-zero object generation');
      const xref = await readClassicXrefStreaming(handle, { allowNonZeroGeneration: true });
      expect(xref.entries.get(10)).toEqual({ offset: offset10, gen: 2, inUse: true });
      expect(xref.entries.get(1)).toEqual({
        offset: Buffer.byteLength('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1'),
        gen: 0,
        inUse: true,
      });

      const streaming = createStreamingPdfReader(handle, xref, () => undefined);
      const resolved = await streaming.reader.resolve({ kind: 'ref', id: '10 2 R' });
      expect(resolved.kind).toBe('dict');
      if (resolved.kind === 'dict') {
        const hello = resolved.entries.get('Hello');
        expect(hello).toEqual({ kind: 'number', value: 42 });
      }

      await expect(streaming.reader.resolve({ kind: 'ref', id: '10 1 R' }))
        .resolves.toEqual({ kind: 'null', danglingRef: true });
      await expect(streaming.reader.resolve({ kind: 'ref', id: '10 0 R' }))
        .resolves.toEqual({ kind: 'null', danglingRef: true });
      await expect(streaming.reader.resolve({ kind: 'ref', id: '11 2 R' }))
        .resolves.toEqual({ kind: 'null', danglingRef: true });
    } finally {
      await handle.close();
    }
  });
});

it('encodes Korean PDF names as the same UTF-8 bytes as spot names', () => {
  expect(encodePdfName('금색')).toBe('#EA#B8#88#EC#83#89');
  expect(encodePdfName('금색')).toBe(encodePdfSpotName('금색'));
});
