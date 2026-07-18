import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Slider } from '@/components/ui/slider';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  Settings2,
  MoveHorizontalIcon,
  ExpandIcon,
  Columns2Icon,
  ALargeSmall,
  PanelRightIcon,
  PanelRightCloseIcon,
} from 'lucide-react';
import { LayoutDocument } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import { ColorRegistry, FontLoader } from 'layout-element';
import { ColumnSettingDialog } from '@/components/editor/column-setting-dialog';
import type { ColumnSetting } from '@/components/editor/column-setting-dialog';
import { DEFAULT_COLUMN_SETTING } from '@/components/editor/column-setting-dialog';
import { TextStyleDialog } from '@/components/editor/text-style-dialog';
import type { TextStyleSetting, ParagraphStyleSetting } from '@/components/editor/text-style-dialog';
import {
  DEFAULT_TEXT_STYLE_SETTING,
  DEFAULT_PARAGRAPH_STYLE_SETTING,
} from '@/components/editor/text-style-dialog';
import { EditorSidebar } from '@/components/editor/editor-sidebar';

const INITIAL_CONTAINER_SIZE = { width: 0, height: 0 };
const PADDING = 32;
const MM_TO_PX = 3.7795275591;

type ZoomMode = 'auto' | 'width' | 'custom';

const ZOOM_SLIDER_MIN = 10;
const ZOOM_SLIDER_MAX = 150;
const ZOOM_SLIDER_STEP = 1;

const SIDEBAR_DEFAULT_WIDTH = 288;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 560;
const RESIZER_WIDTH = 4;
const SIDEBAR_TRANSITION_MS = 200;

type LayoutEditorProps = {
  documentData: DocumentData | null;
  onDocumentDataChange: (data: DocumentData | null) => void;
  width?: number | undefined;
  height?: number | undefined;
  onPageSizeChange?: (width: number, height: number) => void;
  emptyMessage?: string;
  className?: string;
  paddingTop?: number | undefined;
  paddingBottom?: number | undefined;
  paddingLeft?: number | undefined;
  paddingRight?: number | undefined;
};

export function LayoutEditor({
  documentData,
  onDocumentDataChange,
  width,
  height,
  onPageSizeChange,
  emptyMessage = '새 지면을 만들거나 열면 편집 영역이 표시됩니다',
  className,
  paddingTop = 0,
  paddingBottom = 0,
  paddingLeft = 0,
  paddingRight = 0,
}: LayoutEditorProps): React.ReactElement {
  const previewRef = React.useRef<HTMLDivElement>(null);
  const [previewContainerSize, setPreviewContainerSize] = React.useState(INITIAL_CONTAINER_SIZE);
  const [zoomMode, setZoomMode] = React.useState<ZoomMode>('width');
  const [customZoom, setCustomZoom] = React.useState(100);
  const [columnSettingOpen, setColumnSettingOpen] = React.useState(false);
  const [textStyleOpen, setTextStyleOpen] = React.useState(false);

  const [columnSetting, setColumnSetting] = React.useState<ColumnSetting>(DEFAULT_COLUMN_SETTING);
  const [textStyle, setTextStyle] = React.useState<TextStyleSetting>(DEFAULT_TEXT_STYLE_SETTING);
  const [paragraphStyle, setParagraphStyle] =
    React.useState<ParagraphStyleSetting>(DEFAULT_PARAGRAPH_STYLE_SETTING);

  const [sidebarOpen, setSidebarOpen] = React.useState(true);
  const [sidebarWidth, setSidebarWidth] = React.useState(SIDEBAR_DEFAULT_WIDTH);
  const [sidebarAnimating, setSidebarAnimating] = React.useState(false);

  const onDocumentDataChangeRef = React.useRef(onDocumentDataChange);
  onDocumentDataChangeRef.current = onDocumentDataChange;
  const onPageSizeChangeRef = React.useRef(onPageSizeChange);
  onPageSizeChangeRef.current = onPageSizeChange;

  React.useEffect(() => {
    const colorRegistry = ColorRegistry.getInstance();
    const fontLoader = FontLoader.getInstance();
    void (async () => {
      try {
        await colorRegistry.init();
        await fontLoader.init();
      } catch {
        // Managers may fail to load resources in dev; that's acceptable for now
      }
    })();
  }, []);

  React.useEffect(() => {
    const element = previewRef.current;
    if (!element) return;

    const updateSize = (): void => {
      const rect = element.getBoundingClientRect();
      setPreviewContainerSize({ width: rect.width, height: rect.height });
    };

    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, []);

  const autoFitScale = React.useMemo(() => {
    if (width === undefined || height === undefined || previewContainerSize.width === 0 || previewContainerSize.height === 0) {
      return 1;
    }
    const maxW = previewContainerSize.width - PADDING * 2;
    const maxH = previewContainerSize.height - PADDING * 2;
    const docPxW = width * MM_TO_PX;
    const docPxH = height * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, [width, height, previewContainerSize]);

  const widthFitScale = React.useMemo(() => {
    if (width === undefined || previewContainerSize.width === 0) {
      return 1;
    }
    const maxW = previewContainerSize.width - PADDING * 2;
    const docPxW = width * MM_TO_PX;
    return Math.max(0.05, maxW / docPxW);
  }, [width, previewContainerSize]);

  const previewScale = zoomMode === 'auto' ? autoFitScale : zoomMode === 'width' ? widthFitScale : customZoom / 100;

  const displayZoomPercent = React.useMemo(() => {
    if (zoomMode === 'auto') return Math.round(autoFitScale * 100);
    if (zoomMode === 'width') return Math.round(widthFitScale * 100);
    return customZoom;
  }, [zoomMode, autoFitScale, widthFitScale, customZoom]);

  const canOpenColumnSetting = width !== undefined && height !== undefined;

  const handleColumnSettingChange = React.useCallback((setting: ColumnSetting): void => {
    setColumnSetting(setting);
  }, []);

  const handleTextStyleChange = React.useCallback((style: TextStyleSetting): void => {
    setTextStyle(style);
  }, []);

  const handleParagraphStyleChange = React.useCallback((style: ParagraphStyleSetting): void => {
    setParagraphStyle(style);
  }, []);

  const handleSidebarToggle = React.useCallback((): void => {
    setSidebarAnimating(true);
    setSidebarOpen((prev) => !prev);
    window.setTimeout(() => setSidebarAnimating(false), SIDEBAR_TRANSITION_MS);
  }, []);

  const handleSidebarResizeStart = React.useCallback((): void => {
    setSidebarAnimating(false);
  }, []);

  const handleSidebarResize = React.useCallback((clientX: number): void => {
    const root = previewRef.current?.closest('[data-layout-editor-root]') as HTMLElement | null;
    if (!root) return;
    const rootRect = root.getBoundingClientRect();
    const next = rootRect.right - clientX;
    const clamped = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(SIDEBAR_MAX_WIDTH, next),
    );
    setSidebarWidth(clamped);
  }, []);

  void onDocumentDataChangeRef;
  void onPageSizeChangeRef;

  return (
    <div
      data-layout-editor-root
      className={cn('flex-1 flex flex-col min-h-0 rounded-lg border overflow-hidden', className)}
    >
      <div className="flex items-center gap-2 border-b bg-background/95 px-3 py-1.5 backdrop-blur-sm">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setColumnSettingOpen(true)}
                disabled={!canOpenColumnSetting}
                className="size-7"
                aria-label="단 설정"
              >
                <Columns2Icon className="size-3.5" />
              </Button>
            )}
          />
          <TooltipContent>단 설정</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setTextStyleOpen(true)}
                disabled={!canOpenColumnSetting}
                className="size-7"
                aria-label="글자 스타일"
              >
                <ALargeSmall className="size-3.5" />
              </Button>
            )}
          />
          <TooltipContent>글자 스타일</TooltipContent>
        </Tooltip>

        <div className="flex-1" />

        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleSidebarToggle}
                className="size-7"
                aria-label={sidebarOpen ? '사이드바 접기' : '사이드바 펼치기'}
              >
                {sidebarOpen
                  ? <PanelRightCloseIcon className="size-3.5" />
                  : <PanelRightIcon className="size-3.5" />}
              </Button>
            )}
          />
          <TooltipContent>{sidebarOpen ? '사이드바 접기' : '사이드바 펼치기'}</TooltipContent>
        </Tooltip>
      </div>

      <div className="flex-1 flex min-h-0">
        <div ref={previewRef} className="relative flex-1 min-w-0 min-h-0 bg-muted/90">
          <div className="h-full overflow-auto p-4">
            {documentData && width !== undefined && height !== undefined ? (
              <div style={{
                boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
                width: `${width * previewScale}mm`,
                height: `${height * previewScale}mm`,
                overflow: 'hidden',
              }}
              >
                <div
                  className="overflow-hidden"
                  style={{
                    width: `${width}mm`,
                    height: `${height}mm`,
                    transform: `scale(${previewScale})`,
                    transformOrigin: 'top left',
                  }}
                >
                  <LayoutDocument data={documentData} />
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center text-sm text-muted-foreground" style={{ minHeight: '100%' }}>
                {emptyMessage}
              </div>
            )}
          </div>

          <div className="absolute right-6 bottom-3 flex items-center gap-1.5 rounded-md border bg-background/95 px-2 py-1 shadow-sm backdrop-blur-sm">
            <ButtonGroup>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('size-7', zoomMode === 'auto' && 'bg-accent text-accent-foreground hover:bg-accent/80')}
                onClick={() => { setZoomMode('auto'); setCustomZoom(Math.round(autoFitScale * 100)); }}
                aria-label="화면 맞춤"
              >
                <ExpandIcon className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('size-7', zoomMode === 'width' && 'bg-accent text-accent-foreground hover:bg-accent/80')}
                onClick={() => { setZoomMode('width'); setCustomZoom(Math.round(widthFitScale * 100)); }}
                aria-label="너비 맞춤"
              >
                <MoveHorizontalIcon className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('size-7', zoomMode === 'custom' && 'bg-accent text-accent-foreground hover:bg-accent/80')}
                onClick={() => { setZoomMode('custom'); setCustomZoom(100); }}
                aria-label="100%"
              >
                <Settings2 className="size-3.5" />
              </Button>
            </ButtonGroup>
            <Slider
              value={[displayZoomPercent]}
              onValueChange={(value: number | readonly number[]) => {
                const v = Array.isArray(value) ? value[0] : value;
                if (v !== undefined) {
                  setCustomZoom(v);
                }
                if (zoomMode !== 'custom') {
                  setZoomMode('custom');
                }
              }}
              min={ZOOM_SLIDER_MIN}
              max={ZOOM_SLIDER_MAX}
              step={ZOOM_SLIDER_STEP}
              className="w-20!"
            />
            <span className="text-xs font-medium text-muted-foreground tabular-nums w-8 text-right">
              {displayZoomPercent}%
            </span>
          </div>
        </div>

        <SidebarResizer
          visible={sidebarOpen}
          animating={sidebarAnimating}
          onResizeStart={handleSidebarResizeStart}
          onResize={handleSidebarResize}
        />

        <EditorSidebar
          style={{
            width: sidebarOpen ? `${sidebarWidth}px` : '0px',
            transition: sidebarAnimating
              ? `width ${SIDEBAR_TRANSITION_MS}ms ease`
              : 'none',
          }}
        />
      </div>

      {canOpenColumnSetting && (
        <ColumnSettingDialog
          open={columnSettingOpen}
          onOpenChange={setColumnSettingOpen}
          setting={columnSetting}
          onConfirm={(setting) => {
            handleColumnSettingChange(setting);
            setColumnSettingOpen(false);
          }}
          pageWidth={width!}
          pageHeight={height!}
          paddingTop={paddingTop}
          paddingBottom={paddingBottom}
          paddingLeft={paddingLeft}
          paddingRight={paddingRight}
        />
      )}
      {canOpenColumnSetting && (
        <TextStyleDialog
          open={textStyleOpen}
          onOpenChange={setTextStyleOpen}
          textStyle={textStyle}
          onTextStyleChange={handleTextStyleChange}
          paragraphStyle={paragraphStyle}
          onParagraphStyleChange={handleParagraphStyleChange}
        />
      )}
    </div>
  );
}

type SidebarResizerProps = {
  visible: boolean;
  animating: boolean;
  onResizeStart: () => void;
  onResize: (clientX: number) => void;
};

function SidebarResizer({
  visible,
  animating,
  onResizeStart,
  onResize,
}: SidebarResizerProps): React.ReactElement {
  const [active, setActive] = React.useState(false);

  const handlePointerDown = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    setActive(true);
    onResizeStart();
    (e.target as HTMLDivElement).setPointerCapture(e.pointerId);
  }, [onResizeStart]);

  const handlePointerMove = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    if (!active) return;
    onResize(e.clientX);
  }, [active, onResize]);

  const handlePointerUp = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    setActive(false);
    (e.target as HTMLDivElement).releasePointerCapture(e.pointerId);
  }, []);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={cn(
        'shrink-0 cursor-col-resize bg-border transition-colors',
        active ? 'bg-primary' : 'hover:bg-primary/60',
      )}
      style={{
        width: visible ? `${RESIZER_WIDTH}px` : '0px',
        transition: animating ? `width ${SIDEBAR_TRANSITION_MS}ms ease` : 'none',
        opacity: visible ? 1 : 0,
        pointerEvents: visible ? 'auto' : 'none',
      }}
    />
  );
}