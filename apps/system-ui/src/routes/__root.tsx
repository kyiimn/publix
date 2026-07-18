import { createRootRoute, Link, Outlet } from '@tanstack/react-router';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell } from '../components/layout/app-shell';
import { RouteSearchMemoryProvider } from '@/contexts/route-search-memory-context';

function NotFoundComponent(): React.ReactElement {
  return (
    <div className="flex flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">페이지를 찾을 수 없습니다</h1>
      <Link to="/" className="text-primary underline">홈으로 돌아가기</Link>
    </div>
  );
}

export const Route = createRootRoute({
  component: (): React.ReactElement => (
    <SidebarProvider>
      <TooltipProvider>
        <RouteSearchMemoryProvider>
          <AppShell>
            <Outlet />
          </AppShell>
        </RouteSearchMemoryProvider>
      </TooltipProvider>
    </SidebarProvider>
  ),
  notFoundComponent: NotFoundComponent,
});
