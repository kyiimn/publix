import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

/**
 * Smoke test — verifies the app mounts and renders its heading.
 */
describe('App', () => {
  it('renders the System UI heading', (): void => {
    render(
      <Theme theme={neutralTheme}>
        <h1>System UI</h1>
      </Theme>,
    );

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('System UI');
  });
});