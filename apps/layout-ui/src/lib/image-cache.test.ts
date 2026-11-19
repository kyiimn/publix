import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchBlob } = vi.hoisted(() => ({ fetchBlob: vi.fn() }));

vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return { ...actual, fetchBlob };
});

const { imageUrlLoader, releaseLayoutImageCache, invalidateImageCache, reloadImageByUid } =
  await import('./image-cache');

let objectUrlCounter = 0;
const createObjectURL = vi.fn((_obj: Blob | MediaSource): string => {
  objectUrlCounter += 1;
  return `blob:test-${objectUrlCounter}`;
});
const revokeObjectURL = vi.fn((_url: string): void => {});

beforeEach(() => {
  // 모듈 레벨 `imageUrlCache`는 테스트 간 누적되므로 먼저 비워 격리한다.
  releaseLayoutImageCache();
  fetchBlob.mockReset();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  objectUrlCounter = 0;
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * `imageUrlLoader`는 `URLLoader(url, data)` 2-인자 시그니처를 가진다. 두 번째
 * 인자는 구현에서 사용하지 않으므로 최소 유효 `ImageData`를 채워 호출한다.
 *
 * @param url - 로드할 이미지 URL
 * @returns 로더 결과
 */
const load = (url: string): ReturnType<typeof imageUrlLoader> =>
  imageUrlLoader(url, { type: 'image', dpi: 96, url });

/**
 * `url` property와 `reloadImage()` 스파이를 가진 스텁 이미지 요소를 만든다.
 * `<x-layout-image>`는 layout-element가 이미 등록하므로 실제 요소를 만들고,
 * `url`/`reloadImage`를 테스트 더블로 덮어 엔진 렌더 부작용을 피한다.
 *
 * @param url - 요소의 `url` 값 (e.g. `IMAGE/{uid}`)
 * @returns 스텁 요소와 `reloadImage` 스파이
 */
const makeImageStub = (url: string): { element: HTMLElement; reloadImage: ReturnType<typeof vi.fn> } => {
  const element = document.createElement('x-layout-image') as HTMLElement;
  Object.defineProperty(element, 'url', { value: url, writable: true, configurable: true });
  const reloadImage = vi.fn();
  Object.defineProperty(element, 'reloadImage', { value: reloadImage, writable: true, configurable: true });
  return { element, reloadImage };
};

describe('imageUrlLoader', () => {
  it('fetches and caches IMAGE/ urls via fetchBlob', async () => {
    fetchBlob.mockResolvedValue(new ArrayBuffer(4));

    const result = await load('IMAGE/abc');

    expect(fetchBlob).toHaveBeenCalledWith('/storage/image/abc?variant=work');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(result).toBe('blob:test-1');
  });

  it('fetches and caches AD/ urls via fetchBlob', async () => {
    fetchBlob.mockResolvedValue(new ArrayBuffer(4));

    const result = await load('AD/def');

    expect(fetchBlob).toHaveBeenCalledWith('/storage/ad/def?variant=work');
    expect(result).toBe('blob:test-1');
  });

  it('returns the cached blob URL without re-fetching the same URL', async () => {
    fetchBlob.mockResolvedValue(new ArrayBuffer(4));

    const first = await load('IMAGE/abc');
    const second = await load('IMAGE/abc');

    expect(first).toBe('blob:test-1');
    expect(second).toBe('blob:test-1');
    expect(fetchBlob).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('passes through non-IMAGE/AD/ urls unchanged', async () => {
    const result = await load('https://example.com/other.png');

    expect(result).toBe('https://example.com/other.png');
    expect(fetchBlob).not.toHaveBeenCalled();
  });
});

describe('releaseLayoutImageCache', () => {
  it('revokes every cached blob URL and clears the cache', async () => {
    fetchBlob.mockResolvedValue(new ArrayBuffer(4));
    await load('IMAGE/abc');
    await load('IMAGE/def');

    releaseLayoutImageCache();

    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    // 캐시가 비워졌으므로 다음 요청은 재조회한다.
    await load('IMAGE/abc');
    expect(fetchBlob).toHaveBeenCalledTimes(3);
  });
});

describe('invalidateImageCache', () => {
  it('revokes and removes only the target uid, keeping other entries', async () => {
    fetchBlob.mockResolvedValue(new ArrayBuffer(4));
    await load('IMAGE/abc');
    await load('IMAGE/def');

    invalidateImageCache('abc');

    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-1');
    // abc는 무효화 → 재조회, def는 캐시 유지 → 재조회 없음.
    await load('IMAGE/abc');
    await load('IMAGE/def');
    expect(fetchBlob).toHaveBeenCalledTimes(3);
  });
});

describe('reloadImageByUid', () => {
  it('reloads only elements whose url matches IMAGE/{uid}', () => {
    const target = makeImageStub('IMAGE/abc');
    const other = makeImageStub('IMAGE/other');
    const unrelated = makeImageStub('https://example.com/x.png');
    document.body.appendChild(target.element);
    document.body.appendChild(other.element);
    document.body.appendChild(unrelated.element);

    reloadImageByUid('abc');

    expect(target.reloadImage).toHaveBeenCalledTimes(1);
    expect(other.reloadImage).not.toHaveBeenCalled();
    expect(unrelated.reloadImage).not.toHaveBeenCalled();
  });
});
