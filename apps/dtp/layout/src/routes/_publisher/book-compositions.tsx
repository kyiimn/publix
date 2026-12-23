import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { BookCompositionListDialog } from '@/components/book-composition';

const BookCompositionDialogRoute = (): React.ReactElement => {
  const navigate = useNavigate();

  return (
    <BookCompositionListDialog
      open
      onOpenChange={(open) => {
        if (!open) void navigate({ to: '/' });
      }}
    />
  );
};

export const Route = createFileRoute('/_publisher/book-compositions')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: BookCompositionDialogRoute,
});
