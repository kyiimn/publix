/**
 * Auth-related types for cts/layout.
 * Pure TypeScript — no React or runtime dependencies.
 */
import type { MeResponse } from '@publix/cts-dto';

/** Current authentication state consumed by the UI layer. */
export type AuthState = {
  user: MeResponse | null;
  isAuthenticated: boolean;
  isLoading: boolean;
};

/** Actions available through the auth context. */
export type AuthActions = {
  login: (loginId: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  loadUser: () => Promise<void>;
};

/**
 * Role-based redirect paths after authentication.
 * Values are registered route path templates — 지면편집/광고지면편집 are
 * optional path param routes, so their entries are the route templates.
 */
export type RedirectPath = '/admin' | '/planner' | '/editor/{-$uid}' | '/ad-editor/{-$uid}' | '/desk' | '/print-control';

/** Merged shape exposed by AuthProvider — state + actions. */
export type AuthContextType = AuthState & AuthActions;