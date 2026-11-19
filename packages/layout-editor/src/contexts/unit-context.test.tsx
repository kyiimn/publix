/**
 * UnitContext 바인딩 테스트.
 *
 * Provider는 `EditorResourceRegistry.loadUnitConfig()`로 업체 단위 설정을 로딩한다:
 * - 설정 반환 → 응답 단위로 바인딩
 * - `undefined`(최초 상태) 및 오류 → 기본값(mm/%/%) 폴백
 * 변환 수학 자체는 `src/lib/units.test.ts`가 담당한다.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act, type RenderHookResult } from '@testing-library/react';
import { type ReactNode } from 'react';
import { UnitProvider, useUnits, type UnitContextValue } from './unit-context';
import { EditorResourceRegistry } from '../lib/editor-resources';
import type { CompanyUnitConfig } from '../lib/units';

const makeConfig = (overrides: Partial<CompanyUnitConfig> = {}): CompanyUnitConfig => ({
  fontSize: 'Q',
  lineGap: 'percent',
  letterSpacing: 'percent',
  ...overrides,
});

const renderWithinProvider = (companyUid = 'c-1'): RenderHookResult<UnitContextValue, unknown> =>
  renderHook<UnitContextValue, unknown>(() => useUnits(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <UnitProvider companyUid={companyUid}>{children}</UnitProvider>
    ),
  });

describe('useUnits', () => {
  afterEach(() => {
    EditorResourceRegistry.reset();
  });

  it('throws when used outside UnitProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => { });
    expect(() => renderHook(() => useUnits())).toThrow('useUnits must be used within a UnitProvider');
    spy.mockRestore();
  });

  it('로딩 전 기본값(mm/%/%)을 노출하고, 로더 응답으로 갱신한다', async () => {
    const loadUnitConfig = vi.fn(async () => makeConfig({ fontSize: 'Q', lineGap: 'H', letterSpacing: 'U' }));
    EditorResourceRegistry.register({ loadUnitConfig });
    const { result } = renderWithinProvider();
    expect(result.current.units).toEqual({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
    await waitFor(() => {
      expect(result.current.units).toEqual({ fontSize: 'Q', lineGap: 'H', letterSpacing: 'U' });
    });
    expect(result.current.labels).toEqual({ fontSize: 'Q', lineGap: 'H', letterSpacing: 'U' });
    expect(loadUnitConfig).toHaveBeenCalledTimes(1);
  });

  it('undefined(최초 상태)면 기본값(mm/%/%)으로 폴백한다', async () => {
    const loadUnitConfig = vi.fn(async () => undefined);
    EditorResourceRegistry.register({ loadUnitConfig });
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(loadUnitConfig).toHaveBeenCalledTimes(1);
    });
    expect(result.current.units).toEqual({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
  });

  it('오류(네트워크 등)도 기본값으로 폴백한다', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => { });
    const loadUnitConfig = vi.fn(async () => {
      throw new Error('boom');
    });
    EditorResourceRegistry.register({ loadUnitConfig });
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(loadUnitConfig).toHaveBeenCalledTimes(1);
    });
    expect(result.current.units).toEqual({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
    warnSpy.mockRestore();
  });

  it('reload가 단위 설정을 다시 불러와 갱신한다', async () => {
    const loadUnitConfig = vi
      .fn<() => Promise<CompanyUnitConfig | undefined>>()
      .mockResolvedValueOnce(makeConfig({ fontSize: 'Q' }))
      .mockResolvedValueOnce(makeConfig({ fontSize: 'mm' }));
    EditorResourceRegistry.register({ loadUnitConfig });
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.fontSize).toBe('Q');
    });
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.units.fontSize).toBe('mm');
    expect(result.current.labels.fontSize).toBe('mm');
  });

  it('reload 시 undefined 반환이면 기본값으로 폴백하고 throw하지 않는다', async () => {
    const loadUnitConfig = vi
      .fn<() => Promise<CompanyUnitConfig | undefined>>()
      .mockResolvedValueOnce(makeConfig({ fontSize: 'Q' }))
      .mockResolvedValueOnce(undefined);
    EditorResourceRegistry.register({ loadUnitConfig });
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.fontSize).toBe('Q');
    });
    await act(async () => {
      await expect(result.current.reload()).resolves.toBeUndefined();
    });
    expect(result.current.units).toEqual({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
  });

  it('fontSize 변환이 로딩된 단위로 바인딩된다 — 200(Q): 4mm ↔ 16Q', async () => {
    EditorResourceRegistry.register({ loadUnitConfig: async () => makeConfig({ fontSize: 'Q' }) });
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.fontSize).toBe('Q');
    });
    expect(result.current.fontSizeToUi(4)).toBeCloseTo(16, 10);
    expect(result.current.fontSizeToStyle(16)).toBeCloseTo(4, 10);
  });

  it('lineGap 변환이 로딩된 단위로 바인딩된다 — percent: ratio 스타일 직행', async () => {
    EditorResourceRegistry.register({ loadUnitConfig: async () => makeConfig({ lineGap: 'percent' }) });
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.lineGap).toBe('percent');
    });
    expect(result.current.lineGapToUi(1.25, 'ratio', 4)).toBeCloseTo(125, 10);
    expect(result.current.lineGapToStyle(150)).toEqual({ lineGap: 1.5, lineGapMode: 'ratio' });
  });

  it('letterSpacing 변환이 로딩된 단위로 바인딩된다 — percent: -0.1em ↔ -10%', async () => {
    EditorResourceRegistry.register({ loadUnitConfig: async () => makeConfig({ letterSpacing: 'percent' }) });
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.letterSpacing).toBe('percent');
    });
    expect(result.current.letterSpacingToUi(-0.1)).toBeCloseTo(-10, 10);
    expect(result.current.letterSpacingToStyle(-10)).toBeCloseTo(-0.1, 10);
  });
});
