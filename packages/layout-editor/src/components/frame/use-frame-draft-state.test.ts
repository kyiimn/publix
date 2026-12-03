// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  countFrameCategoryChanges,
  getUniformSideValue,
  setCornerRadius,
  toBulkRadius,
} from './frame-style';
import { useFrameDraftState } from './use-frame-draft-state';

describe('frame-style utilities', () => {
  it('toBulkRadius normalizes uniform radii and returns null for non-uniform/empty', () => {
    expect(toBulkRadius(5)).toBe(5);
    expect(toBulkRadius({ tl: 4, tr: 4, br: 4, bl: 4 })).toBe(4);
    expect(toBulkRadius({ tl: 5, tr: 3 })).toBeNull();
    expect(toBulkRadius(0)).toBeNull();
    expect(toBulkRadius(undefined)).toBeNull();
  });

  it('setCornerRadius updates a single corner while preserving others', () => {
    expect(setCornerRadius(5, 'tl', 2)).toEqual({ tl: 2, tr: 5, br: 5, bl: 5 });
    expect(setCornerRadius({ tl: 5 }, 'tr', 3)).toEqual({ tl: 5, tr: 3, br: 0, bl: 0 });
  });

  it('getUniformSideValue returns scalar only when all four sides match', () => {
    expect(getUniformSideValue(2, 2, 2, 2)).toBe(2);
    expect(getUniformSideValue(2, 3, 2, 2)).toBeNull();
    expect(getUniformSideValue(undefined, 2, 2, 2)).toBeNull();
  });

  it('countFrameCategoryChanges counts non-default attributes per category', () => {
    expect(countFrameCategoryChanges({ paddingTop: 2, paddingLeft: 2 }, 'padding')).toBe(2);
    expect(countFrameCategoryChanges({ borderColor: 'black', borderRadius: 4, shape: 'ellipse' }, 'border')).toBe(3);
    expect(countFrameCategoryChanges({ backgroundColor: 'cyan', opacity: 0.5 }, 'fill')).toBe(2);
    expect(countFrameCategoryChanges({ lineStrokeWidth: 0.3, lineStrokeColor: 'black' }, 'line')).toBe(0);
    expect(countFrameCategoryChanges({ lineStrokeWidth: 1, lineStrokeColor: 'red', lineEndArrow: 'triangle' }, 'line')).toBe(3);
  });
});

describe('useFrameDraftState', () => {
  it('computes minimal delta patch on confirm and resets category', () => {
    const { result } = renderHook(() =>
      useFrameDraftState({
        initialFrameStyle: { paddingTop: 2, paddingRight: 2, paddingBottom: 2, paddingLeft: 2, borderRadius: 5 },
        open: true,
        selectionKey: 'k1',
      }),
    );

    act(() => {
      result.current.patchFrameStyle({
        borderRadius: { tl: 3, tr: 5, br: 5, bl: 5 },
        backgroundColor: 'cyan',
      });
    });

    expect(result.current.buildConfirmPatch()).toEqual({
      borderRadius: { tl: 3, tr: 5, br: 5, bl: 5 },
      backgroundColor: 'cyan',
    });

    act(() => {
      result.current.resetCategory('padding');
    });

    expect(result.current.buildConfirmPatch()).toMatchObject({
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: 0,
      paddingLeft: 0,
    });
  });

  it('filters master-only fields when isMasterEditing is false', () => {
    const { result } = renderHook(() =>
      useFrameDraftState({
        initialFrameStyle: {},
        open: true,
        selectionKey: 'k1',
        isMasterEditing: false,
      }),
    );

    act(() => {
      result.current.patchFrameStyle({ masterLayer: 'overlay', opacity: 0.8 });
    });

    expect(result.current.buildConfirmPatch()).toEqual({ opacity: 0.8 });
  });

  it('emits shape: rect when initial shape is undefined (mixed multi-select) and user explicitly selects rect', () => {
    const { result } = renderHook(() =>
      useFrameDraftState({
        initialFrameStyle: {},
        open: true,
        selectionKey: 'mixed-shape',
      }),
    );

    expect(result.current.buildConfirmPatch()).toEqual({});

    act(() => {
      result.current.patchFrameStyle({ shape: 'rect' });
    });

    expect(result.current.buildConfirmPatch()).toEqual({ shape: 'rect' });
  });
});
