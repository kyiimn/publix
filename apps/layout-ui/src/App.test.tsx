import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';

beforeAll((): void => {
  vi.stubGlobal('scrollTo', vi.fn());
});

const router = createRouter({ routeTree });

describe('Index route', () => {
  it('renders the layout-ui heading', async (): Promise<void> => {
    render(<RouterProvider router={router} />);
    const heading = await screen.findByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('layout-ui');
  });
});