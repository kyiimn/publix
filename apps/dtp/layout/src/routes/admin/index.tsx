import * as React from 'react';
import { createFileRoute } from '@tanstack/react-router';

/**
 * Renders the company admin landing page.
 *
 * @returns The admin landing page element.
 * @throws This component does not throw.
 *
 * @example
 * ```tsx
 * <Route path="/admin/" component={AdminIndexPage} />
 * ```
 */
function AdminIndexPage(): React.ReactElement {
  return (
    <div className="flex flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">관리 페이지</h1>
      <p className="text-muted-foreground">좌측 메뉴에서 항목을 선택하세요.</p>
    </div>
  );
}

export const Route = createFileRoute('/admin/')({
  component: AdminIndexPage,
});
