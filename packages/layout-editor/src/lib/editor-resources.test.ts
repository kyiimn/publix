import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorResourceRegistry } from './editor-resources';

describe('EditorResourceRegistry', () => {
  afterEach(() => {
    EditorResourceRegistry.reset();
  });

  it('returns safe empty/undefined fallbacks when no loaders are registered', async () => {
    await expect(EditorResourceRegistry.loadFonts()).resolves.toEqual([]);
    await expect(EditorResourceRegistry.loadColors()).resolves.toEqual([]);
    await expect(EditorResourceRegistry.loadStylePresets()).resolves.toEqual([]);
    await expect(EditorResourceRegistry.loadUnitConfig()).resolves.toBeUndefined();
    expect(() => EditorResourceRegistry.releaseImageCache()).not.toThrow();
  });

  it('invokes registered loaders and reset clears them', async () => {
    const releaseSpy = vi.fn();
    EditorResourceRegistry.register({
      loadFonts: async () => [{ name: 'Myoungjo' }],
      loadColors: async () => [{ name: 'K100', cyan: 0, magenta: 0, yellow: 0, black: 255 }],
      loadStylePresets: async () => [{ uid: 'p-1', name: '본문', textStyle: { fontSize: 4 }, paragraphStyle: {} }],
      loadUnitConfig: async () => ({ fontSize: 'Q', lineGap: 'H', letterSpacing: 'U' }),
      releaseImageCache: releaseSpy,
    });

    await expect(EditorResourceRegistry.loadFonts()).resolves.toEqual([{ name: 'Myoungjo' }]);
    await expect(EditorResourceRegistry.loadColors()).resolves.toEqual([
      { name: 'K100', cyan: 0, magenta: 0, yellow: 0, black: 255 },
    ]);
    await expect(EditorResourceRegistry.loadStylePresets()).resolves.toEqual([
      { uid: 'p-1', name: '본문', textStyle: { fontSize: 4 }, paragraphStyle: {} },
    ]);
    await expect(EditorResourceRegistry.loadUnitConfig()).resolves.toEqual({
      fontSize: 'Q',
      lineGap: 'H',
      letterSpacing: 'U',
    });
    EditorResourceRegistry.releaseImageCache();
    expect(releaseSpy).toHaveBeenCalledTimes(1);

    EditorResourceRegistry.reset();
    await expect(EditorResourceRegistry.loadFonts()).resolves.toEqual([]);
  });
});

