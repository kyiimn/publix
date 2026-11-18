import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { LogOut, ArrowRightLeft, Check, KeyRound, Bot } from 'lucide-react';
import { useAuth } from '@/stores/auth-store';
import { shouldShowMcpManagement } from '@/lib/mcp-menu-policy';
import { stripBasePath } from '@/lib/base-path';
import { ChangePasswordDialog, McpManagementDialog } from '@/components/user';
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import type { RedirectPath } from '@/types';

/** Available screens for the navigation combobox, keyed by redirect path. */
const SCREEN_OPTIONS: { value: RedirectPath; label: string }[] = [
  { value: '/admin', label: '관리' },
  { value: '/planner', label: '지면계획' },
  { value: '/editor/{-$uid}', label: '지면편집' },
  { value: '/ad-editor/{-$uid}', label: '광고편집' },
  { value: '/print-control', label: '공정모니터링' },
  { value: '/desk', label: '데스크' },
];

/** Check if the user can access a given screen based on their role flags. */
function canAccess(path: RedirectPath, user: { isAdmin?: boolean; isPlanner?: boolean; isEditor?: boolean; isAd?: boolean; isPrintControl?: boolean; isUse?: boolean }): boolean {
  switch (path) {
    case '/admin':
      return user.isAdmin === true;
    case '/planner':
      return user.isPlanner === true || user.isAdmin === true;
    case '/desk':
      return user.isUse === true || user.isAdmin === true;
    case '/editor/{-$uid}':
      return user.isEditor === true || user.isPlanner === true || user.isAdmin === true;
    case '/ad-editor/{-$uid}':
      return user.isAd === true || user.isAdmin === true;
    case '/print-control':
      return true;
    default:
      return false;
  }
}

/** Determine the current screen from a pathname. */
function currentScreenFromPath(pathname: string): RedirectPath {
  if (pathname.startsWith('/admin')) return '/admin';
  if (pathname.startsWith('/planner')) return '/planner';
  if (pathname.startsWith('/ad-editor')) return '/ad-editor/{-$uid}';
  if (pathname.startsWith('/print-control')) return '/print-control';
  if (pathname.startsWith('/desk')) return '/desk';
  return '/editor/{-$uid}';
}

export function SidebarUserNav(): React.ReactElement {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { state } = useSidebar();
  const isCollapsed = state === 'collapsed';
  const [changePasswordOpen, setChangePasswordOpen] = React.useState(false);
  const [mcpManagementOpen, setMcpManagementOpen] = React.useState(false);

  const locationPath = typeof window !== 'undefined'
    ? stripBasePath(window.location.pathname, import.meta.env.BASE_URL)
    : '/';
  const currentScreen = currentScreenFromPath(locationPath);

  const handleScreenChange = React.useCallback(
    (value: string | null) => {
      if (!value || value === currentScreen) return;
      if (value === '/editor/{-$uid}' || value === '/ad-editor/{-$uid}') {
        // params 미지정 시 현재 uid를 상속하므로, 명시적으로 제거해 bare로 진입한다.
        void navigate({ to: value, params: { uid: undefined } });
        return;
      }
      void navigate({ to: value as Exclude<RedirectPath, '/editor/{-$uid}' | '/ad-editor/{-$uid}'> });
    },
    [navigate, currentScreen],
  );

  const handleLogout = React.useCallback(() => {
    void logout();
  }, [logout]);

  // Derive initials from user name
  const initials = user?.name
    ? user.name
      .split(' ')
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
    : '?';

  const accessibleScreens = user ? SCREEN_OPTIONS.filter((opt) => canAccess(opt.value, user)) : [];

  return (
    <SidebarFooter>
      <SidebarMenu>
        {/* Screen navigation combobox */}
        {accessibleScreens.length > 1 && (
          <SidebarMenuItem>
            {isCollapsed ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <SidebarMenuButton
                      tooltip="화면 이동"
                      className="group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2!"
                    />
                  }
                >
                  <ArrowRightLeft className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="right" align="start" className="w-40">
                  {accessibleScreens.map((opt) => (
                    <DropdownMenuItem
                      key={opt.value}
                      onClick={() => handleScreenChange(opt.value)}
                    >
                      <Check className={opt.value === currentScreen ? 'size-4' : 'size-4 opacity-0'} />
                      {opt.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <div className="flex items-center gap-2 px-2">
                <ArrowRightLeft className="size-3.5 shrink-0 text-sidebar-foreground/70" />
                <Select value={currentScreen} onValueChange={handleScreenChange}>
                  <SelectTrigger className="h-7 flex-1 border-sidebar-border bg-transparent hover:bg-sidebar-accent">
                    <SelectValue>
                      {accessibleScreens.find((opt) => opt.value === currentScreen)?.label ?? '관리'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {accessibleScreens.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </SidebarMenuItem>
        )}

        {/* User info + logout dropdown */}
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger
              className="w-full"
              render={
                <SidebarMenuButton
                  size="lg"
                  className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                />
              }
            >
              <div className="flex aspect-square size-8 items-center justify-center bg-sidebar-primary text-sidebar-primary-foreground text-xs font-semibold">
                {initials}
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">{user?.name ?? '사용자'}</span>
                <span className="truncate text-xs">{user?.deptName ?? user?.loginId ?? ''}</span>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-56">
              <div className="px-2 py-1.5">
                <p className="text-sm font-medium">{user?.name ?? '사용자'}</p>
                <p className="text-xs text-muted-foreground">{user?.loginId ?? ''}</p>
                {user?.companyName && (
                  <p className="text-xs text-muted-foreground">{user.companyName}</p>
                )}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="cursor-pointer"
                onClick={() => setChangePasswordOpen(true)}
              >
                <KeyRound className="mr-2 size-4" />
                비밀번호 변경
              </DropdownMenuItem>
              {shouldShowMcpManagement(user?.mcpLimit) && (
                <DropdownMenuItem
                  className="cursor-pointer"
                  onClick={() => setMcpManagementOpen(true)}
                >
                  <Bot className="mr-2 size-4" />
                  MCP 관리
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                className="cursor-pointer text-destructive focus:text-destructive"
                onClick={handleLogout}
              >
                <LogOut className="mr-2 size-4" />
                로그아웃
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
      <ChangePasswordDialog open={changePasswordOpen} onOpenChange={setChangePasswordOpen} />
      <McpManagementDialog open={mcpManagementOpen} onOpenChange={setMcpManagementOpen} />
    </SidebarFooter>
  );
}