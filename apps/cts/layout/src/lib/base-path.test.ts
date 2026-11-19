import { describe, expect, it } from 'vitest';
import { normalizeBasePath, stripBasePath, toViteBase } from './base-path';

describe('normalizeBasePath', () => {
  it('returns root for unset, empty, and slash values', () => {
    expect(normalizeBasePath(undefined)).toBe('/');
    expect(normalizeBasePath(null)).toBe('/');
    expect(normalizeBasePath('')).toBe('/');
    expect(normalizeBasePath('   ')).toBe('/');
    expect(normalizeBasePath('/')).toBe('/');
  });

  it('adds a leading slash and removes trailing slashes', () => {
    expect(normalizeBasePath('publix')).toBe('/publix');
    expect(normalizeBasePath('/publix')).toBe('/publix');
    expect(normalizeBasePath('/publix/')).toBe('/publix');
    expect(normalizeBasePath('/a/b///')).toBe('/a/b');
  });
});

describe('toViteBase', () => {
  it('always ends with a trailing slash', () => {
    expect(toViteBase('/')).toBe('/');
    expect(toViteBase('/publix')).toBe('/publix/');
    expect(toViteBase('/a/b')).toBe('/a/b/');
  });
});

describe('stripBasePath', () => {
  it('returns the pathname unchanged for root deployment', () => {
    expect(stripBasePath('/planner', '/')).toBe('/planner');
    expect(stripBasePath('/', '/')).toBe('/');
    expect(stripBasePath('', '/')).toBe('/');
  });

  it('removes the deployment prefix', () => {
    expect(stripBasePath('/publix/editor/abc', '/publix')).toBe('/editor/abc');
    expect(stripBasePath('/publix/planner', '/publix/')).toBe('/planner');
    expect(stripBasePath('/publix', '/publix')).toBe('/');
  });

  it('does not truncate pathnames outside the base', () => {
    expect(stripBasePath('/publixx/editor', '/publix')).toBe('/publixx/editor');
    expect(stripBasePath('/editor', '/publix')).toBe('/editor');
  });
});
