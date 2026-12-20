import { describe, expect, it } from 'vitest';
import { buildColorOverridePayload } from './color-override-dialog';
import { formatPublicationType, toTitlePayload } from './index';

describe('title helpers', () => {
  it('maps publication types and builds title payloads', (): void => {
    expect(formatPublicationType('BOOK')).toBe('도서');
    expect(formatPublicationType('MAGAZINE')).toBe('잡지');
    expect(
      toTitlePayload({
        name: '월간 DTP',
        publicationType: 'MAGAZINE',
        subtitle: '부제',
        imprint: '',
        series: '',
        issn: '12345678',
      }),
    ).toEqual({
      name: '월간 DTP',
      publicationType: 'MAGAZINE',
      subtitle: '부제',
      imprint: '',
      series: '',
      issn: '12345678',
    });
  });

  it('builds color override items: HIDE nulls channels, others keep numeric channels', (): void => {
    const result = buildColorOverridePayload([
      { swatchKey: 'Body', operation: 'HIDE', c: '99', m: '0', y: '0', k: '0' },
      { swatchKey: 'Accent', operation: 'OVERRIDE', c: '100', m: '0', y: '0', k: '0' },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items).toEqual([
      { swatchKey: 'Body', operation: 'HIDE', c: null, m: null, y: null, k: null, sort: 0 },
      { swatchKey: 'Accent', operation: 'OVERRIDE', c: 100, m: 0, y: 0, k: 0, sort: 1 },
    ]);
  });

  it('rejects empty, duplicate, and out-of-range override rows', (): void => {
    expect(
      buildColorOverridePayload([
        { swatchKey: ' ', operation: 'HIDE', c: '0', m: '0', y: '0', k: '0' },
      ]).ok,
    ).toBe(false);
    expect(
      buildColorOverridePayload([
        { swatchKey: 'Dup', operation: 'HIDE', c: '0', m: '0', y: '0', k: '0' },
        { swatchKey: 'Dup', operation: 'HIDE', c: '0', m: '0', y: '0', k: '0' },
      ]).ok,
    ).toBe(false);
    expect(
      buildColorOverridePayload([
        { swatchKey: 'Bad', operation: 'EXTEND', c: '101', m: '0', y: '0', k: '0' },
      ]).ok,
    ).toBe(false);
  });
});
