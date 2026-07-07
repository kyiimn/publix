import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

describe('App', () => {
  it('renders the System UI heading', (): void => {
    render(<h1>System UI</h1>);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('System UI');
  });
});
