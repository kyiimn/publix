import * as React from 'react';
import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * Renders the publisher home route with an intentionally empty body area.
 *
 * The publication, book composition, and document template lists are opened
 * as dialogs from the sidebar navigation.
 *
 * @returns An empty publisher workspace body.
 * @throws This component does not throw.
 */
const PublisherHomePage = (): React.ReactElement => (
  <div className="flex min-h-0 flex-1 flex-col" />
);

export const Route = createFileRoute('/_publisher/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: PublisherHomePage,
});
