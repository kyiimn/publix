/**
 * "MCP 관리" 사이드바 메뉴 표시 규칙 순수 함수 테스트.
 *
 * 규칙:
 * - `-1`(MCP 비활성) → 숨김(false)
 * - 그 외 값 → 표시(true)
 * - `undefined`(/auth/me 로딩 중) → 표시(true): 기존 동작과 동일하게 로딩 중 메뉴가
 *   깜빡이며 사라지는 것을 방지한다.
 */
import { describe, it, expect } from 'vitest';
import { shouldShowMcpManagement } from './mcp-menu-policy';

describe('shouldShowMcpManagement', () => {
  it('-1 (MCP 비활성) → false', () => {
    expect(shouldShowMcpManagement(-1)).toBe(false);
  });

  it('0 (제한 0건) → true', () => {
    expect(shouldShowMcpManagement(0)).toBe(true);
  });

  it('5 (제한 5건) → true', () => {
    expect(shouldShowMcpManagement(5)).toBe(true);
  });

  it('undefined (로딩 중) → true — 메뉴 깜빡임 제거를 위해 표시 유지', () => {
    expect(shouldShowMcpManagement(undefined)).toBe(true);
  });
});
