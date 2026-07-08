import { useAuth } from '@/stores/auth-store';
import { getRedirectPath } from '@/stores/auth-store';
import type { RedirectPath } from '@/types';

/** Returns the role-based redirect path for the current user, or null if unauthenticated. */
export const useRedirectPath = (): RedirectPath | null => {
  const { user } = useAuth();
  return user !== null ? getRedirectPath(user) : null;
};