import * as React from 'react';
import type { DocumentData } from 'layout-element/react';
import { EditorSidebar } from '@/components/editor/editor-sidebar';
import { type LayoutEditorRole } from '@/components/editor/box-role';
import {
  SidebarResizer,
  SIDEBAR_TRANSITION_MS,
} from '@/components/editor/sidebar-resizer';

/**
 * Default sidebar width (px) when first mounted.
 */
const SIDEBAR_DEFAULT_WIDTH = 360;
/**
 * Minimum sidebar width (px) enforced during resize.
 */
const SIDEBAR_MIN_WIDTH = 320;
/**
 * Maximum sidebar width (px) enforced during resize.
 */
const SIDEBAR_MAX_WIDTH = 560;

/**
 * Props for the {@link EditorSidebarPanel} container.
 *
 * The panel owns its width and resize-animation state internally, but the
 * open/closed state is controlled by the parent (the toggle button lives in
 * the toolbar, not in the panel). Resize math needs the editor root's bounding
 * rect, so the parent passes the root element ref.
 */
export type EditorSidebarPanelProps = {
  /** Whether the sidebar is currently open. Controlled by the parent. */
  open: boolean;
  /**
   * Ref to the layout-editor root element. Used to compute the available width
   * during a resize drag (`rootRect.right - clientX`).
   */
  rootRef: React.RefObject<HTMLElement | null>;
  /** LayoutEditor 역할. 사이드바 탭 가시성을 제어한다. */
  role?: LayoutEditorRole;
  /** 지면 데이터의 매체 UID. 패턴 탭으로 전달된다. */
  mediaUid?: string;
  /** 현재 지면 데이터. 패턴 탭의 ELEMENT 미리보기에 사용된다. */
  documentData?: DocumentData;
};

/**
 * Editor sidebar container — wraps {@link EditorSidebar} with a resize handle
 * and owns the width / resize-animation state.
 *
 * The parent controls `open` and renders the toggle button in its toolbar.
 * The panel reports nothing back; it only consumes `open` and `rootRef`.
 *
 * @example
 * ```tsx
 * const rootRef = React.useRef<HTMLDivElement>(null);
 * const [sidebarOpen, setSidebarOpen] = React.useState(true);
 *
 * <div ref={rootRef} data-layout-editor-root>
 *   {/* toolbar with a toggle button calling setSidebarOpen(o => !o) *\/}
 *   <EditorSidebarPanel open={sidebarOpen} rootRef={rootRef} />
 * </div>
 * ```
 *
 * @param props - {@link EditorSidebarPanelProps}
 * @returns The rendered sidebar panel (resizer + sidebar).
 */
export const EditorSidebarPanel = ({
  open,
  rootRef,
  role,
  mediaUid,
  documentData,
}: EditorSidebarPanelProps): React.ReactElement => {
  const [sidebarWidth, setSidebarWidth] =
    React.useState<number>(SIDEBAR_DEFAULT_WIDTH);
  const [sidebarAnimating, setSidebarAnimating] =
    React.useState<boolean>(false);
  const prevOpen = React.useRef<boolean>(open);

  if (prevOpen.current !== open) {
    prevOpen.current = open;
    setSidebarAnimating(true);
  }

  React.useEffect(() => {
    if (!sidebarAnimating) return;
    const timer = window.setTimeout(
      () => setSidebarAnimating(false),
      SIDEBAR_TRANSITION_MS,
    );
    return (): void => {
      window.clearTimeout(timer);
    };
  }, [sidebarAnimating]);

  const handleResizeStart = React.useCallback((): void => {
    setSidebarAnimating(false);
  }, []);

  const handleResize = React.useCallback((clientX: number): void => {
    const root = rootRef.current;
    if (!root) return;
    const rootRect = root.getBoundingClientRect();
    const next = rootRect.right - clientX;
    const clamped = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(SIDEBAR_MAX_WIDTH, next),
    );
    setSidebarWidth(clamped);
  }, [rootRef]);

  return (
    <>
      <SidebarResizer
        visible={open}
        animating={sidebarAnimating}
        onResizeStart={handleResizeStart}
        onResize={handleResize}
      />
      <EditorSidebar
        role={role}
        mediaUid={mediaUid}
        documentData={documentData}
        style={{
          width: open ? `${sidebarWidth}px` : '0px',
          transition: sidebarAnimating
            ? `width ${SIDEBAR_TRANSITION_MS}ms ease`
            : 'none',
        }}
      />
    </>
  );
};