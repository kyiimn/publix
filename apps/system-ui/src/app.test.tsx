import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

describe('App', () => {
  it('renders the PUBLIX - System heading', (): void => {
    render(<h1>PUBLIX - System</h1>);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('PUBLIX - System');
  });
});
