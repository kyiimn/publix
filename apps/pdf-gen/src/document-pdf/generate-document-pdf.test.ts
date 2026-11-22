import { describe, it, expect, vi } from 'vitest';
import { resolveColorSet } from './resolve-color-set.js';
import type { ColorSet } from './load-colors.js';

/** K 채널만 지정한 CMYK 색 팩토리. */
const k = (value: number): ColorSet[string] => ({ c: 0, m: 0, y: 0, k: value });

describe('resolveColorSet — 색 우선순위 (S5·S6, §8.1)', () => {
  it('S5: 문서 임베드 colors가 최우선 (input.colorSet·DB 무시, 시점 고정)', async () => {
    const loadFromDb = vi.fn(async () => ({ DB: k(1) }) as ColorSet);
    const result = await resolveColorSet(
      { DOC: k(255) },
      { INPUT: k(2) },
      loadFromDb,
    );
    expect(result).toEqual({ DOC: k(255) });
    expect(loadFromDb).not.toHaveBeenCalled();
  });

  it('S6: 문서 colors 없으면 사전 로드 input.colorSet 폴백', async () => {
    const loadFromDb = vi.fn(async () => ({ DB: k(1) }) as ColorSet);
    const result = await resolveColorSet(
      undefined,
      { INPUT: k(2) },
      loadFromDb,
    );
    expect(result).toEqual({ INPUT: k(2) });
    expect(loadFromDb).not.toHaveBeenCalled();
  });

  it('S6: 둘 다 없으면 DB 로드 (레거시 문서 폴백)', async () => {
    const loadFromDb = vi.fn(async () => ({ DB: k(1) }) as ColorSet);
    const result = await resolveColorSet(undefined, undefined, loadFromDb);
    expect(result).toEqual({ DB: k(1) });
    expect(loadFromDb).toHaveBeenCalledTimes(1);
  });
});
