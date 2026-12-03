// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useStyleDraftState } from './use-style-draft-state';

describe('useStyleDraftState', () => {
  it('초기값을 시드하고 부분 패치 및 undefined 키 제거를 수행한다', () => {
    const { result } = renderHook(() =>
      useStyleDraftState({
        initial: {
          styleName: '본문',
          textStyle: { fontFamily: '명조', fontSize: 4 },
          paragraphStyle: { textAlign: 'justify', lineGap: 1.5 },
        },
      }),
    );

    expect(result.current.styleName).toBe('본문');
    expect(result.current.textStyle).toEqual({ fontFamily: '명조', fontSize: 4 });

    act(() => {
      result.current.patchTextStyle({ fontSize: 5, color: 'black' });
      result.current.patchParagraphStyle({ lineGap: undefined, spaceBefore: 2 });
    });

    expect(result.current.textStyle).toEqual({ fontFamily: '명조', fontSize: 5, color: 'black' });
    expect(result.current.paragraphStyle).toEqual({ textAlign: 'justify', spaceBefore: 2 });
    expect('lineGap' in result.current.paragraphStyle).toBe(false);
  });

  it('clearOverrides와 reset이 정상 동작한다', () => {
    const { result } = renderHook(() =>
      useStyleDraftState({
        initial: {
          styleName: '제목',
          textStyle: { fontSize: 8 },
          paragraphStyle: { textAlign: 'center' },
        },
      }),
    );

    act(() => {
      result.current.clearOverrides();
    });
    expect(result.current.styleName).toBe('제목');
    expect(result.current.textStyle).toEqual({});
    expect(result.current.paragraphStyle).toEqual({});

    act(() => {
      result.current.reset({
        styleName: undefined,
        textStyle: { fontSize: 4 },
        paragraphStyle: {},
      });
    });
    expect(result.current.styleName).toBeUndefined();
    expect(result.current.textStyle).toEqual({ fontSize: 4 });
  });

  it('명명 스타일 전환 시 기본값 키를 제거해 shadowing을 방지하고 toSubmittedStyles가 오버라이드만 반환한다', () => {
    const { result } = renderHook(() =>
      useStyleDraftState({
        initial: {
          styleName: undefined,
          textStyle: { fontFamily: 'Batang', fontSize: 4, color: 'black' },
          paragraphStyle: { lineGap: 1.5, textAlign: 'justify' },
        },
      }),
    );

    expect(result.current.hasOverrides).toBe(false);

    act(() => {
      result.current.setStyleName('제목');
    });

    expect(result.current.styleName).toBe('제목');
    expect(result.current.textStyle).toEqual({});
    expect(result.current.paragraphStyle).toEqual({});
    expect(result.current.hasOverrides).toBe(false);
    expect(result.current.toSubmittedStyles()).toEqual({
      styleName: '제목',
      textStyle: {},
      paragraphStyle: {},
    });

    act(() => {
      result.current.patchTextStyle({ fontSize: 10 });
    });
    expect(result.current.hasOverrides).toBe(true);
    expect(result.current.toSubmittedStyles()).toEqual({
      styleName: '제목',
      textStyle: { fontSize: 10 },
      paragraphStyle: {},
    });

    act(() => {
      result.current.setStyleName(undefined);
    });
    expect(result.current.styleName).toBeUndefined();
    expect(result.current.textStyle.fontSize).toBe(10);
    expect(result.current.textStyle.fontFamily).toBe('');
  });
});
