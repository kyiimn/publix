import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import type { AuthContextType } from '@/stores/auth-store';
import { AuthProvider } from '@/stores/auth-store';

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: vi.fn(async () => undefined),
}));

beforeAll(() => {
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

describe('DTP layout routes', () => {
  it('renders the login page for unauthenticated users', async () => {
    const router = createRouter({ routeTree, context: { auth: mockAuth } });
    render(
      <AuthProvider>
        <RouterProvider router={router} context={{ auth: mockAuth }} />
      </AuthProvider>,
    );
    const heading = await screen.findByRole('heading', { level: 1 });
    expect(heading.textContent).toContain('PUBLIX DTP');
    expect(screen.getByLabelText('로그인 ID')).toBeTruthy();
    expect(screen.getByLabelText('비밀번호')).toBeTruthy();
  });
});
