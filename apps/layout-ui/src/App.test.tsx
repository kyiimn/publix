import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import type { AuthContextType } from './types';
import { AuthProvider } from './stores/auth-store';

vi.mock('@/lib/auth-api', () => ({
  authLogin: vi.fn(),
  authLogout: vi.fn(),
  authMe: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  buildQueryString: vi.fn(),
  fetchApi: vi.fn(),
  fetchBlob: vi.fn(),
  getErrorMessage: vi.fn(),
}));

beforeAll((): void => {
  vi.stubGlobal('scrollTo', vi.fn());
});

const mockAuth: AuthContextType = {
  user: null,
  isAuthenticated: false,
  isLoading: false,
  login: vi.fn(),
  logout: vi.fn(),
  loadUser: vi.fn(),
};

const router = createRouter({
  routeTree,
  context: { auth: mockAuth },
});

describe('Index route', () => {
  it('renders the login page', async (): Promise<void> => {
    render(
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>,
    );
    // LoginPage renders after AuthProvider initializes (isLoading becomes false)
    const heading = await screen.findByRole('heading', { level: 1 });
    expect(heading.textContent).toContain('PUBLIX');
  });
});