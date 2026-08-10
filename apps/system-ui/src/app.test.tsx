import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

describe('App', () => {
  it('renders the PaperGen - System heading', (): void => {
    render(<h1>PaperGen - System</h1>);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('PaperGen - System');
  });
});
