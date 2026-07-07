import { createRootRoute, Outlet, useRouter } from '@tanstack/react-router';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import { AppShell } from '../components/layout/AppShell';
import { VStack } from '@astryxdesign/core/Layout';
import { Heading } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';

function NotFoundComponent(): React.ReactElement {
  const router = useRouter();
  return (
    <VStack gap={4} style={{ padding: 'var(--spacing-6)' }}>
      <Heading level={1}>페이지를 찾을 수 없습니다</Heading>
      <Button
        label="회사 목록으로 돌아가기"
        variant="primary"
        onClick={() => router.navigate({ to: '/companies' })}
      />
    </VStack>
  );
}

export const Route = createRootRoute({
  component: (): React.ReactElement => (
    <Theme theme={neutralTheme} mode="system">
      <AppShell>
        <Outlet />
      </AppShell>
    </Theme>
  ),
  notFoundComponent: NotFoundComponent,
});