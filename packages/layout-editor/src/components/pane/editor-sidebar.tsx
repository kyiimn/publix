import * as React from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@publix/ui';
import { PagePane, type PagePaneProps } from './page-pane';
import { FrameTreePane, type FrameTreeHostProps } from './frame-tree-pane';
import { FrameStyleInspectorPane, type FrameStyleInspectorPaneProps } from './frame-style-inspector-pane';
import { PreflightPane, type PreflightHostProps } from './preflight-pane';
import { TextStyleInspectorPane, type TextStyleInspectorPaneProps } from './text-style-inspector-pane';
import type { DocumentData } from 'layout-element/react';
import {
  SidebarResizer,
  SIDEBAR_TRANSITION_MS,
} from './sidebar-resizer';
import type { PanelRegistration, PanelSlotProps } from '../panel/panel-registry';
import { useEditorFeatures } from '../features/features-context';

/**
 * {@link EditorSidebar}의 ref를 통해 외부에서 읽을 수 있는 메서드.
 * 사이드바의 현재 활성 탭을 수집하는 데 사용한다.
 */
export type EditorSidebarHandle = {
  /** 현재 활성 탭 키를 반환한다. EditorMetadata 저장 시 호출한다. */
  getActiveTab: () => string;
  /** 사이드바의 활성 탭을 외부에서 전환한다. */
  switchTab: (tab: string) => void;
};

type EditorSidebarProps = {
  className?: string;
  /** 사이드바 탭으로 조립할 패널 (순서대로 노출). */
  panels: readonly PanelRegistration[];
  /** 현재 지면 데이터. 패턴 탭 미리보기·프레임 패널에 사용된다. */
  pageData?: DocumentData;
  /** Whether the sidebar is currently open. Controlled by the parent. */
  open: boolean;
  /** Called when the user requests to toggle the sidebar open/close state. */
  onToggle: () => void;
  /**
   * Ref to the layout-editor root element. Used to compute the available width
   * during a resize drag (`rootRect.right - clientX`).
   */
  rootRef: React.RefObject<HTMLElement | null>;
  /** 페이지 패널에 전달할 포커스 상태와 핸들러. */
  pagePane?: PagePaneProps;
  /** 프레임 패널에 전달할 포커스 상태·편집 모드·삭제 핸들러. */
  frameTreePane?: FrameTreeHostProps;
  /** 상시 프레임 속성 인스펙터 패널에 전달할 선택 프레임 스타일·크기·핸들러. */
  frameInspectorPane?: FrameStyleInspectorPaneProps;
  /** 프리플라이트(검수) 패널에 전달할 포커스 상태·이슈 선택 핸들러. */
  preflightPane?: PreflightHostProps;
  /** 상시 스타일 인스펙터 패널에 전달할 선택 스타일·명명 스타일 핸들러. */
  styleInspectorPane?: TextStyleInspectorPaneProps;
  /** 복원할 초기 활성 탭 키. 목록에 없으면 첫 패널 키로 폴백한다. */
  initialActiveTab?: string;
};

const SIDEBAR_DEFAULT_WIDTH = 400;
const SIDEBAR_MIN_WIDTH = 320;
const SIDEBAR_MAX_WIDTH = 560;

const EditorSidebar = React.forwardRef<EditorSidebarHandle, EditorSidebarProps>(function EditorSidebar({
  panels,
  pageData,
  open,
  onToggle,
  rootRef,
  pagePane,
  frameTreePane,
  frameInspectorPane,
  preflightPane,
  styleInspectorPane,
  initialActiveTab,
}, sidebarRef): React.ReactElement {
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

  const features = useEditorFeatures();
  const visiblePanels = React.useMemo(
    () => (features.pages ? panels : panels.filter((panel) => panel.key !== 'page')),
    [panels, features.pages],
  );
  const panelKeys = React.useMemo(() => visiblePanels.map((panel) => panel.key), [visiblePanels]);
  const defaultTab = initialActiveTab !== undefined && panelKeys.includes(initialActiveTab)
    ? initialActiveTab
    : (visiblePanels[0]?.key ?? '');
  const [activeTab, setActiveTab] = React.useState<string>(defaultTab);
  React.useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  React.useImperativeHandle(sidebarRef, (): EditorSidebarHandle => ({
    getActiveTab: (): string => activeTab,
    switchTab: (tab: string): void => setActiveTab(tab),
  }), [activeTab]);

  return (
    <>
      <SidebarResizer
        open={open}
        onResizeStart={handleResizeStart}
        onResize={handleResize}
        onToggle={onToggle}
      />
      <div
        style={{
          width: open ? `${sidebarWidth}px` : '0px',
          transition: sidebarAnimating
            ? `width ${SIDEBAR_TRANSITION_MS}ms ease`
            : 'none',
        }}
        className="flex h-full shrink-0 flex-col overflow-hidden bg-background"
      >
        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex h-full flex-col gap-0 bg-muted/60">
          <TabsList variant="line" className="h-auto w-full justify-start overflow-x-auto rounded-none border-b border-b-border p-0">
            {visiblePanels.map((panel) => (
              <TabsTrigger
                key={panel.key}
                value={panel.key}
                className="max-w-20"
              >
                {panel.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="flex-1 min-h-0 overflow-hidden border-l">
            {visiblePanels.map((panel) => {
              const slotProps: PanelSlotProps = {
                ...(pageData !== undefined && { pageData }),
                sidebarOpen: open,
              };
              if (panel.key === 'page') {
                return (
                  <TabsContent key={panel.key} value={panel.key} className="m-0 h-full data-active:block">
                    {pagePane ? <PagePane {...pagePane} /> : null}
                  </TabsContent>
                );
              }
              if (panel.key === 'frame') {
                return (
                  <TabsContent key={panel.key} value={panel.key} className="m-0 h-full data-active:block">
                    {frameTreePane ? <FrameTreePane pageData={pageData} {...frameTreePane} /> : null}
                  </TabsContent>
                );
              }
              if (panel.key === 'frame-props') {
                return (
                  <TabsContent key={panel.key} value={panel.key} className="m-0 h-full data-active:block">
                    {frameInspectorPane ? <FrameStyleInspectorPane {...frameInspectorPane} /> : null}
                  </TabsContent>
                );
              }
              if (panel.key === 'style') {
                return (
                  <TabsContent key={panel.key} value={panel.key} className="m-0 h-full data-active:block">
                    {styleInspectorPane ? <TextStyleInspectorPane {...styleInspectorPane} /> : null}
                  </TabsContent>
                );
              }
              if (panel.key === 'preflight') {
                return (
                  <TabsContent key={panel.key} value={panel.key} keepMounted className="m-0 h-full data-active:block">
                    <PreflightPane pageData={pageData} {...preflightPane} />
                  </TabsContent>
                );
              }
              const PanelComponent = panel.component;
              return (
                <TabsContent key={panel.key} value={panel.key} className="m-0 h-full data-active:block">
                  <PanelComponent {...slotProps} />
                </TabsContent>
              );
            })}
          </div>
        </Tabs>
      </div>
    </>
  );
});

export { EditorSidebar };
