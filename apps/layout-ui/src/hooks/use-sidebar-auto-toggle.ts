import * as React from 'react';
import { useSidebar } from '@/components/ui/sidebar';

/**
 * 지면 편집 시작/종료 시 사이드바를 자동으로 접거나 펼친다.
 *
 * `active`가 false → true로 전환되면 사이드바를 접고,
 * true → false로 전환되면 사이드바를 펼친다.
 * `active`가 변하지 않는 한 사용자가 수동으로 toggle한 상태를 유지한다.
 *
 * @param active - 현재 편집 중 여부
 *
 * @example
 * // editor route:
 * function EditorPage(): React.ReactElement {
 *   const isEditing = editingUid !== null;
 *   // SidebarProvider 내부 어딘가에서:
 *   useSidebarAutoToggle(isEditing);
 * }
 *
 * @returns 항상 null (아무것도 렌더하지 않음)
 */
function useSidebarAutoToggle(active: boolean): null {
  const { setOpen } = useSidebar();
  const prevActiveRef = React.useRef<boolean>(active);

  React.useEffect(() => {
    if (prevActiveRef.current === active) return;
    prevActiveRef.current = active;
    setOpen(!active);
  }, [active, setOpen]);

  return null;
}

type SidebarAutoToggleProps = {
  active: boolean;
};

/**
 * `useSidebarAutoToggle` 훅을 호출하는 보이지 않는 컴포넌트.
 *
 * `SidebarProvider` 내부에 배치하여 `active` 변화에 따라
 * 사이드바를 자동으로 접거나 펼친다.
 *
 * @param props.active - 현재 편집 중 여부
 * @returns null (아무것도 렌더하지 않음)
 *
 * @example
 * <SidebarProvider>
 *   <SidebarAutoToggle active={isEditing} />
 *   <AppShell>...</AppShell>
 * </SidebarProvider>
 */
function SidebarAutoToggle({ active }: SidebarAutoToggleProps): null {
  useSidebarAutoToggle(active);
  return null;
}

export { useSidebarAutoToggle, SidebarAutoToggle };