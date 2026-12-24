import * as React from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Kbd,
  KbdGroup,
  PaneSash,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@publix/ui';
import { MoreHorizontal, PanelRightClose } from 'lucide-react';
import { InfoPane, type InfoPaneHostProps } from './info-pane';
import { PagePane, type PagePaneProps } from './page-pane';
import { FrameTreePane, type FrameTreeHostProps } from './frame-tree-pane';
import { FrameStyleInspectorPane, type FrameStyleInspectorPaneProps } from './frame-style-inspector-pane';
import { PreflightPane, type PreflightHostProps } from './preflight-pane';
import { TextStyleInspectorPane, type TextStyleInspectorPaneProps } from './text-style-inspector-pane';
import type { DocumentData } from 'layout-element/react';
import { SidebarRail } from './sidebar-rail';
import { INFO_PANEL_KEY, type PanelRegistration, type PanelSlotProps } from '../panel/panel-registry';
import { useEditorFeatures } from '../features/features-context';
import {
  readSidebarWidth,
  SIDEBAR_COLLAPSE_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  writeSidebarWidth,
} from '../../lib/sidebar-width';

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
  /** Called with the requested open state (sash, collapse button, icon rail). */
  onOpenChange: (open: boolean) => void;
  /** 정보 패널에 전달할 현재 면·캔버스 스크롤 영역·안내선 드래그 상태. */
  infoPane?: InfoPaneHostProps;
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
  /** 복원할 초기 활성 탭 키. 목록에 없으면 정보 패널을 뺀 첫 패널 키로 폴백한다. */
  initialActiveTab?: string;
};

/** Sidebar open/close animation duration (ms). */
const SIDEBAR_TRANSITION_MS = 200;
const TAB_OVERFLOW_TRIGGER_WIDTH = 28;

const EditorSidebar = React.forwardRef<EditorSidebarHandle, EditorSidebarProps>(function EditorSidebar({
  panels,
  pageData,
  open,
  onOpenChange,
  infoPane,
  pagePane,
  frameTreePane,
  frameInspectorPane,
  preflightPane,
  styleInspectorPane,
  initialActiveTab,
}, sidebarRef): React.ReactElement {
  const [sidebarWidth, setSidebarWidth] = React.useState<number>(readSidebarWidth);
  const [sashDragging, setSashDragging] = React.useState<boolean>(false);
  const contentId = React.useId();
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

  // 접기·펼치기 버튼은 누르는 순간 사라지므로 포커스를 반대쪽 버튼으로 옮긴다.
  const collapseButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const expandButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const moveFocusRef = React.useRef<boolean>(false);
  React.useEffect(() => {
    if (!moveFocusRef.current) return;
    moveFocusRef.current = false;
    (open ? collapseButtonRef : expandButtonRef).current?.focus();
  }, [open]);

  const handleButtonOpenChange = (next: boolean): void => {
    moveFocusRef.current = true;
    onOpenChange(next);
  };

  const features = useEditorFeatures();
  const visiblePanels = React.useMemo(
    () =>
      panels.filter((panel) => {
        if (panel.key === 'page' && !features.pages) return false;
        if (panel.key === 'index' && !features.index) return false;
        if (panel.key === 'cross-references' && !features.crossReferences) return false;
        if (panel.key === 'book' && !features.book) return false;
        return true;
      }),
    [panels, features.pages, features.index, features.crossReferences, features.book],
  );
  const panelKeys = React.useMemo(() => visiblePanels.map((panel) => panel.key), [visiblePanels]);
  const defaultTab = initialActiveTab !== undefined && panelKeys.includes(initialActiveTab)
    ? initialActiveTab
    : ((visiblePanels.find((panel) => panel.key !== INFO_PANEL_KEY) ?? visiblePanels[0])?.key ?? '');
  const [activeTab, setActiveTab] = React.useState<string>(defaultTab);
  React.useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  React.useImperativeHandle(sidebarRef, (): EditorSidebarHandle => ({
    getActiveTab: (): string => activeTab,
    switchTab: (tab: string): void => setActiveTab(tab),
  }), [activeTab]);

  const tabBarRef = React.useRef<HTMLDivElement | null>(null);
  const tabMeasureRef = React.useRef<HTMLDivElement | null>(null);
  const [overflowKeys, setOverflowKeys] = React.useState<Set<string>>(() => new Set());

  const computeOverflow = React.useCallback((): void => {
    const bar = tabBarRef.current;
    const measure = tabMeasureRef.current;
    if (!bar || !measure) return;

    const containerWidth = bar.clientWidth;
    if (containerWidth <= 0) {
      setOverflowKeys((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }

    const widths = Array.from(measure.children).map(
      (el) => el.getBoundingClientRect().width,
    );
    const totalWidth = widths.reduce((sum, w) => sum + w, 0);
    if (totalWidth <= containerWidth) {
      setOverflowKeys((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }

    const available = Math.max(0, containerWidth - TAB_OVERFLOW_TRIGGER_WIDTH);
    const activeIndex = visiblePanels.findIndex((p) => p.key === activeTab);
    const nextOverflow = new Set<string>();

    // 1차: 앞쪽부터 순서대로 채우기
    let used = 0;
    let activeIncluded = false;
    for (let i = 0; i < visiblePanels.length; i += 1) {
      const panel = visiblePanels[i];
      if (!panel) continue;
      const w = widths[i] ?? 0;
      if (used + w <= available || i === 0) {
        used += w;
        if (i === activeIndex) activeIncluded = true;
      } else {
        nextOverflow.add(panel.key);
      }
    }

    // 활성 탭이 넘침 목록에 들어갔다면, 활성 탭은 항상 표시하고 나머지에서 뒤쪽을 넘김 처리
    if (activeIndex >= 0 && !activeIncluded) {
      nextOverflow.clear();
      const activeWidth = widths[activeIndex] ?? 0;
      const remaining = Math.max(0, available - activeWidth);
      let remUsed = 0;
      for (let i = 0; i < visiblePanels.length; i += 1) {
        if (i === activeIndex) continue;
        const panel = visiblePanels[i];
        if (!panel) continue;
        const w = widths[i] ?? 0;
        if (remUsed + w <= remaining) {
          remUsed += w;
        } else {
          nextOverflow.add(panel.key);
        }
      }
    }

    setOverflowKeys((prev) => {
      if (prev.size === nextOverflow.size && [...prev].every((k) => nextOverflow.has(k))) {
        return prev;
      }
      return nextOverflow;
    });
  }, [visiblePanels, activeTab]);

  React.useLayoutEffect(() => {
    computeOverflow();
  }, [computeOverflow, open, sidebarWidth]);

  React.useEffect(() => {
    const bar = tabBarRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      computeOverflow();
    });
    observer.observe(bar);
    return (): void => {
      observer.disconnect();
    };
  }, [computeOverflow]);

  const shownPanels = React.useMemo(
    () => visiblePanels.filter((panel) => !overflowKeys.has(panel.key)),
    [visiblePanels, overflowKeys],
  );
  const overflowPanels = React.useMemo(
    () => visiblePanels.filter((panel) => overflowKeys.has(panel.key)),
    [visiblePanels, overflowKeys],
  );

  return (
    <>
      <PaneSash
        paneSide="right"
        width={sidebarWidth}
        minWidth={SIDEBAR_MIN_WIDTH}
        maxWidth={SIDEBAR_MAX_WIDTH}
        defaultWidth={SIDEBAR_DEFAULT_WIDTH}
        collapseWidth={SIDEBAR_COLLAPSE_WIDTH}
        open={open}
        onWidthChange={setSidebarWidth}
        onWidthCommit={writeSidebarWidth}
        onOpenChange={onOpenChange}
        onDraggingChange={setSashDragging}
        aria-label="사이드바 너비 조절"
        aria-controls={contentId}
      />
      {!open && (
        <SidebarRail
          panels={visiblePanels}
          activeKey={activeTab}
          expandButtonRef={expandButtonRef}
          onExpand={() => handleButtonOpenChange(true)}
          onSelect={(key) => {
            setActiveTab(key);
            handleButtonOpenChange(true);
          }}
        />
      )}
      <div
        id={contentId}
        inert={!open}
        style={{
          width: open ? `${sidebarWidth}px` : '0px',
          transition: sidebarAnimating && !sashDragging
            ? `width ${SIDEBAR_TRANSITION_MS}ms ease`
            : 'none',
        }}
        className="flex h-full shrink-0 flex-col overflow-hidden bg-background"
      >
        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex h-full flex-col gap-0 bg-muted/60">
          <div className="flex h-8 w-full shrink-0 items-stretch border-b bg-card">
            <div ref={tabBarRef} className="relative flex min-w-0 flex-1 items-stretch overflow-hidden">
              {/* 너비 측정용 숨김 탭 목록 — 가장 넓은 활성 탭 굵기로 잰다 */}
              <div
                ref={tabMeasureRef}
                aria-hidden="true"
                className="pointer-events-none invisible absolute top-0 left-0 flex h-8 whitespace-nowrap"
              >
                {visiblePanels.map((panel) => (
                  <span
                    key={panel.key}
                    className="inline-flex max-w-28 items-center px-2.5 text-xs font-semibold"
                  >
                    {panel.label}
                  </span>
                ))}
              </div>

              <TabsList variant="line" className="h-full! w-fit min-w-0 justify-start gap-0 overflow-hidden rounded-none border-b-0 bg-transparent p-0">
                {shownPanels.map((panel) => (
                  <TabsTrigger
                    key={panel.key}
                    value={panel.key}
                    className="h-full max-w-28 flex-none border-0 px-2.5 py-0 text-xs font-normal focus-visible:ring-inset group-data-horizontal/tabs:after:inset-x-2.5 hover:after:bg-muted-foreground/40 hover:after:opacity-100 data-active:hover:after:bg-primary"
                  >
                    {panel.label}
                  </TabsTrigger>
                ))}
              </TabsList>

              {overflowPanels.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="더 많은 패널 탭"
                        className="mr-0.5 ml-auto size-6 shrink-0 self-center"
                      />
                    }
                  >
                    <MoreHorizontal className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" sideOffset={2} className="min-w-28">
                    {overflowPanels.map((panel) => (
                      <DropdownMenuItem
                        key={panel.key}
                        onClick={() => setActiveTab(panel.key)}
                        className={panel.key === activeTab ? 'font-semibold text-primary' : undefined}
                      >
                        {panel.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>

            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <Button
                    {...props}
                    ref={collapseButtonRef}
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => handleButtonOpenChange(false)}
                    className="mr-1 size-6 shrink-0 self-center"
                    aria-label="사이드바 접기"
                  >
                    <PanelRightClose className="size-3.5" />
                  </Button>
                )}
              />
              <TooltipContent side="bottom" align="end">
                사이드바 접기
                <KbdGroup><Kbd>Ctrl</Kbd><Kbd>\</Kbd></KbdGroup>
              </TooltipContent>
            </Tooltip>
          </div>
          <div className="flex-1 min-h-0 overflow-hidden">
            {visiblePanels.map((panel) => {
              const slotProps: PanelSlotProps = {
                ...(pageData !== undefined && { pageData }),
                sidebarOpen: open,
              };
              if (panel.key === INFO_PANEL_KEY) {
                return (
                  <TabsContent key={panel.key} value={panel.key} className="m-0 h-full data-active:block">
                    {infoPane ? <InfoPane pageData={pageData} sidebarOpen={open} {...infoPane} /> : null}
                  </TabsContent>
                );
              }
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
