import * as React from 'react';
import { createFileRoute } from '@tanstack/react-router';

/**
 * Renders the DTP system console landing page.
 *
 * @returns The landing page element with a pointer to the navigation.
 * @throws This component does not throw.
 */
function IndexPage(): React.ReactElement {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-2xl font-bold">PUBLIX DTP - System</h1>
      <p className="text-muted-foreground">
        사이드바에서 메뉴를 선택하세요. 새 업체를 만든 뒤 기본 계정(OWNER)을 생성하면 DTP 편집기에 로그인할 수 있습니다.
      </p>
    </div>
  );
}

export const Route = createFileRoute('/')({
  component: IndexPage,
});
