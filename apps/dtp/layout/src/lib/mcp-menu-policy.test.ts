import { describe, expect, it } from 'vitest';
import { shouldShowMcpManagement } from './mcp-menu-policy';

describe('shouldShowMcpManagement', () => {
  it('hides the menu when MCP is disabled', () => {
    expect(shouldShowMcpManagement(-1)).toBe(false);
  });

  it('shows the menu for unlimited and capped limits', () => {
    expect(shouldShowMcpManagement(0)).toBe(true);
    expect(shouldShowMcpManagement(5)).toBe(true);
  });

  it('shows the menu while the user is loading', () => {
    expect(shouldShowMcpManagement(undefined)).toBe(true);
  });
});
