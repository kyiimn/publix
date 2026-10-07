/**
 * UnitContext 바인딩 테스트.
 *
 * Provider는 `GET /admin/unit-info`로 업체 단위 설정을 로딩한다:
 * - 200 → 응답 단위로 바인딩
 * - 404(최초 상태) 및 기타 오류 → 기본값(mm/%/%) 폴백
 * 변환 수학 자체는 `src/lib/units.test.ts`가 담당한다.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act, type RenderHookResult } from '@testing-library/react';
import { type ReactNode } from 'react';
import { UnitProvider, useUnits, type UnitContextValue } from './unit-context';
import { fetchApi, ApiError } from '@publix/core';
import type { UnitInfoResponse } from '@publix/dto';

vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    fetchApi: vi.fn(),
  };
});

const mockFetchApi = vi.mocked(fetchApi);

const makeResponse = (overrides: Partial<UnitInfoResponse> = {}): UnitInfoResponse => ({
  uid: 'u-1',
  companyUid: 'c-1',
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
  it('throws when used outside UnitProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => { });
    expect(() => renderHook(() => useUnits())).toThrow('useUnits must be used within a UnitProvider');
    spy.mockRestore();
  });

  it('로딩 전 기본값(mm/%/%)을 노출하고, 200 응답으로 갱신한다', async () => {
    mockFetchApi.mockResolvedValueOnce(
      makeResponse({ fontSize: 'Q', lineGap: 'H', letterSpacing: 'U' }),
    );
    const { result } = renderWithinProvider();
    expect(result.current.units).toEqual({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
    await waitFor(() => {
      expect(result.current.units).toEqual({ fontSize: 'Q', lineGap: 'H', letterSpacing: 'U' });
    });
    expect(result.current.labels).toEqual({ fontSize: 'Q', lineGap: 'H', letterSpacing: 'U' });
    expect(mockFetchApi).toHaveBeenCalledWith('/code/unit-info');
  });

  it('404(최초 상태)면 기본값(mm/%/%)으로 폴백한다', async () => {
    const warnSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
    mockFetchApi.mockRejectedValueOnce(new ApiError(404, 'UnitInfo not found', {}, 'NOT_FOUND'));
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(mockFetchApi).toHaveBeenCalledWith('/code/unit-info');
    });
    expect(result.current.units).toEqual({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
    warnSpy.mockRestore();
  });

  it('그 외 오류(네트워크 등)도 기본값으로 폴백한다', async () => {
    const warnSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
    mockFetchApi.mockRejectedValueOnce(new ApiError(500, 'boom', {}, 'DB_ERROR'));
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(mockFetchApi).toHaveBeenCalledWith('/code/unit-info');
    });
    expect(result.current.units).toEqual({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
    warnSpy.mockRestore();
  });

  it('reload가 단위 설정을 다시 불러와 갱신한다', async () => {
    mockFetchApi.mockResolvedValueOnce(makeResponse({ fontSize: 'Q' }));
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.fontSize).toBe('Q');
    });
    // 관리자가 단위 설정을 mm으로 변경했다 — reload 호출로 반영된다.
    mockFetchApi.mockResolvedValueOnce(makeResponse({ fontSize: 'mm' }));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.units.fontSize).toBe('mm');
    expect(result.current.labels.fontSize).toBe('mm');
  });

  it('reload 실패(404) 시 기본값으로 폴백하고 throw하지 않는다', async () => {
    mockFetchApi.mockResolvedValueOnce(makeResponse({ fontSize: 'Q' }));
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.fontSize).toBe('Q');
    });
    mockFetchApi.mockRejectedValueOnce(new ApiError(404, 'UnitInfo not found', {}, 'NOT_FOUND'));
    await act(async () => {
      await expect(result.current.reload()).resolves.toBeUndefined();
    });
    expect(result.current.units).toEqual({ fontSize: 'mm', lineGap: 'percent', letterSpacing: 'percent' });
  });

  it('fontSize 변환이 로딩된 단위로 바인딩된다 — 200(Q): 4mm ↔ 16Q', async () => {
    mockFetchApi.mockResolvedValueOnce(makeResponse({ fontSize: 'Q' }));
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.fontSize).toBe('Q');
    });
    expect(result.current.fontSizeToUi(4)).toBeCloseTo(16, 10);
    expect(result.current.fontSizeToStyle(16)).toBeCloseTo(4, 10);
  });

  it('lineGap 변환이 로딩된 단위로 바인딩된다 — percent: ratio 스타일 직행', async () => {
    mockFetchApi.mockResolvedValueOnce(makeResponse({ lineGap: 'percent' }));
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.lineGap).toBe('percent');
    });
    expect(result.current.lineGapToUi(1.25, 'ratio', 4)).toBeCloseTo(125, 10);
    expect(result.current.lineGapToStyle(150)).toEqual({ lineGap: 1.5, lineGapMode: 'ratio' });
  });

  it('letterSpacing 변환이 로딩된 단위로 바인딩된다 — percent: -0.1em ↔ -10%', async () => {
    mockFetchApi.mockResolvedValueOnce(makeResponse({ letterSpacing: 'percent' }));
    const { result } = renderWithinProvider();
    await waitFor(() => {
      expect(result.current.units.letterSpacing).toBe('percent');
    });
    expect(result.current.letterSpacingToUi(-0.1)).toBeCloseTo(-10, 10);
    expect(result.current.letterSpacingToStyle(-10)).toBeCloseTo(-0.1, 10);
  });
});