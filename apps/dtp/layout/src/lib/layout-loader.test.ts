import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResourceBundleResponse } from '@publix/dtp-dto';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  fetchBlob: vi.fn(),
  registerRegistry: vi.fn(),
  registerFontLoader: vi.fn(),
  registerColorLoader: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
  fetchBlob: (...args: unknown[]) => mocks.fetchBlob(...args),
  getApiOrigin: () => 'http://localhost:3100',
}));

vi.mock('layout-element', async (importOriginal) => {
  const actual = await importOriginal<typeof import('layout-element')>();
  return {
    ...actual,
    FontLoader: { registerLoader: mocks.registerFontLoader },
    ColorRegistry: { registerLoader: mocks.registerColorLoader },
    LayoutImageElement: { urlLoader: null },
  };
});

vi.mock('@publix/layout-editor', () => ({
  EditorResourceRegistry: {
    register: mocks.registerRegistry,
  },
}));

const { fetchColors, hasLayoutFonts, registerLayoutLoaders, setLayoutResourceTitleUid } =
  await import('./layout-loader');

const sampleBundle: ResourceBundleResponse = {
  fonts: [],
  colors: [
    { name: 'Accent', c: 100, m: 50, y: 0, k: 0 },
    { name: 'Muted', c: 10, m: 20, y: 30, k: 40 },
  ],
  units: null,
  outputPresets: [],
};

describe('layout-loader CMYK percent → byte conversion', () => {
  beforeEach(() => {
    mocks.fetchApi.mockReset();
    mocks.fetchBlob.mockReset();
    mocks.registerRegistry.mockReset();
    mocks.registerFontLoader.mockReset();
    mocks.registerColorLoader.mockReset();
    setLayoutResourceTitleUid(null);
    mocks.fetchApi.mockResolvedValue(sampleBundle);
  });

  it('fetchColors converts DTP 0-100 percent values to 0-255 byte values', async () => {
    setLayoutResourceTitleUid('title-fetch-test');
    const colorSet = await fetchColors();

    expect(colorSet).toEqual({
      Accent: { c: 255, m: 128, y: 0, k: 0 },
      Muted: { c: 26, m: 51, y: 77, k: 102 },
    });
    expect(mocks.fetchApi).toHaveBeenCalledWith('/resources?titleUid=title-fetch-test');
  });

  it('EditorResourceRegistry loadColors callback converts DTP 0-100 percent values to 0-255', async () => {
    setLayoutResourceTitleUid('title-registry-test');
    registerLayoutLoaders({
      imageUrlLoader: vi.fn(),
      releaseImageCache: vi.fn(),
    });

    const registered = mocks.registerRegistry.mock.calls[0]?.[0] as {
      loadColors: () => Promise<
        Array<{ name: string; cyan: number; magenta: number; yellow: number; black: number }>
      >;
    };
    expect(registered).toBeDefined();

    const colors = await registered.loadColors();
    expect(colors).toEqual([
      { name: 'Accent', cyan: 255, magenta: 128, yellow: 0, black: 0 },
      { name: 'Muted', cyan: 26, magenta: 51, yellow: 77, black: 102 },
    ]);
  });

  it('hasLayoutFonts reflects whether the resource bundle contains fonts', async () => {
    setLayoutResourceTitleUid('title-no-fonts');
    await expect(hasLayoutFonts()).resolves.toBe(false);

    setLayoutResourceTitleUid('title-with-fonts');
    mocks.fetchApi.mockResolvedValueOnce({
      ...sampleBundle,
      fonts: [
        {
          uid: 'font-1',
          name: 'Noto Sans KR',
          fileName: 'noto.ttf',
          extension: 'ttf',
          fileSize: 100,
          sort: 0,
        },
      ],
    });
    await expect(hasLayoutFonts()).resolves.toBe(true);
  });
});
