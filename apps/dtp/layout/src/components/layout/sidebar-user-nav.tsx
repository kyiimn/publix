import * as React from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { LogOut, ArrowRightLeft, Check, KeyRound, Bot } from 'lucide-react';
import type { AuthUserResponse } from '@publix/dtp-dto';
import { useAuth } from '@/stores/auth-store';
import { shouldShowMcpManagement } from '@/lib/mcp-menu-policy';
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

/** Top-level DTP screens reachable from the sidebar footer switcher. */
type ScreenPath = '/' | '/admin';

/** Available DTP screens for the navigation combobox. */
const SCREEN_OPTIONS: { value: ScreenPath; label: string }[] = [
  { value: '/admin', label: '관리' },
  { value: '/', label: '출판물' },
];

/**
 * Checks whether the authenticated user may open a screen.
 *
 * `/admin` requires the `ADMIN`/`OPERATOR` company role (matching the API
 * `requireDtpAdmin` rule); every other screen only requires authentication.
 *
 * @param path - Screen path to check.
 * @param user - Authenticated user, or `null` when signed out.
 * @returns `true` when the user may open the screen.
 */
const canAccessScreen = (path: ScreenPath, user: AuthUserResponse | null): boolean => {
  if (user === null) return false;
  if (path === '/admin') {
    return user.companyRole === 'ADMIN' || user.companyRole === 'OPERATOR';
  }
  return true;
};

/**
 * Derives the current DTP screen from a pathname.
 *
 * @param pathname - Current router pathname.
 * @returns The matching screen path (`/admin` or `/`).
 */
const currentScreenFromPath = (pathname: string): ScreenPath =>
  pathname.startsWith('/admin') ? '/admin' : '/';

/**
 * Sidebar footer with a screen switcher and the signed-in user menu — mirrors
 * the CTS shell footer, adapted to DTP screens and company roles.
 *
 * @returns The sidebar footer element with the user dropdown and password dialog.
 * @throws {Error} When rendered outside a `SidebarProvider`.
 */
export const SidebarUserNav = (): React.ReactElement => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { state } = useSidebar();
  const isCollapsed = state === 'collapsed';
  const [changePasswordOpen, setChangePasswordOpen] = React.useState(false);
  const [mcpManagementOpen, setMcpManagementOpen] = React.useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const currentScreen = currentScreenFromPath(pathname);

  const handleScreenChange = React.useCallback(
    (value: string | null): void => {
      if (value === null || value === currentScreen) return;
      void navigate({ to: value as ScreenPath });
    },
    [navigate, currentScreen],
  );

  const handleLogout = React.useCallback((): void => {
    void logout();
  }, [logout]);

  // Derive initials from the user name.
  const initials = user?.name
    ? user.name
      .split(' ')
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
    : '?';

  const accessibleScreens = SCREEN_OPTIONS.filter((opt) => canAccessScreen(opt.value, user));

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
};
