import * as React from 'react';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/print-control/')({
  component: PrintControlIndexPage,
});

function PrintControlIndexPage(): React.ReactElement {
  return (
    <div className="flex flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">공정모니터링 페이지</h1>
      <p className="text-muted-foreground">좌측 메뉴에서 항목을 선택하세요.</p>
    </div>
  );
}