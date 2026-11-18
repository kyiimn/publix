import { describe, expect, it } from 'vitest';
import { shouldConnectLayoutSession } from './layout-session-policy';
import { MCP_LIMIT_DISABLED } from '@publix/dto';

describe('shouldConnectLayoutSession', () => {
  it('returns false when MCP is disabled', () => {
    expect(shouldConnectLayoutSession(false, MCP_LIMIT_DISABLED)).toBe(false);
  });

  it('returns true when MCP limit is zero', () => {
    expect(shouldConnectLayoutSession(false, 0)).toBe(true);
  });

  it('returns true when MCP limit is positive', () => {
    expect(shouldConnectLayoutSession(false, 5)).toBe(true);
  });

  it('returns false when pressed (viewer) even with a valid MCP limit', () => {
    expect(shouldConnectLayoutSession(true, 0)).toBe(false);
  });

  it('returns true while auth is loading (undefined mcpLimit)', () => {
    expect(shouldConnectLayoutSession(false, undefined)).toBe(true);
  });
});
