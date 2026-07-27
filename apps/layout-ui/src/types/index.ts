/**
 * Auth-related types for layout-ui.
 * Pure TypeScript — no React or runtime dependencies.
 */
import type { MeResponse } from '@paper-gen/dto';

/** Current authentication state consumed by the UI layer. */
export type AuthState = {
  user: MeResponse | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
};

/** Actions available through the auth context. */
export type AuthActions = {
  login: (loginId: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  loadUser: () => Promise<void>;
};

/** Role-based redirect paths after authentication. */
export type RedirectPath = '/admin' | '/planner' | '/editor' | '/ad-editor' | '/desk' | '/monitor';

/** Merged shape exposed by AuthProvider — state + actions. */
export type AuthContextType = AuthState & AuthActions;