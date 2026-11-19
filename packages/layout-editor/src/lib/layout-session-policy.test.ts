import { describe, expect, it } from 'vitest';
import { shouldConnectLayoutSession } from './layout-session-policy';

describe('shouldConnectLayoutSession', () => {
  it('returns false when MCP is disabled', () => {
    expect(shouldConnectLayoutSession(false, false)).toBe(false);
  });

  it('returns true when MCP is enabled', () => {
    expect(shouldConnectLayoutSession(false, true)).toBe(true);
  });

  it('returns false when pressed (viewer) even when MCP is enabled', () => {
    expect(shouldConnectLayoutSession(true, true)).toBe(false);
  });

  it('returns true while the entitlement is unknown (undefined)', () => {
    expect(shouldConnectLayoutSession(false, undefined)).toBe(true);
  });
});
