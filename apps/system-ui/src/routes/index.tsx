import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * Index route — /system
 * Redirects to /system/companies (the company list page).
 */
export const Route = createFileRoute('/')({
  beforeLoad: () => {
    throw redirect({ to: '/companies' });
  },
});