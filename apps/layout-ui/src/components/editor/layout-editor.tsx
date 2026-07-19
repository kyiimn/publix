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
  PanelRightIcon,
  PanelRightCloseIcon,
  MousePointer2,
  PencilRuler,
  PencilLine,
  VectorSquare,
  WholeWord,
  SquarePilcrow,
  ImagePlus,
} from 'lucide-react';
import { LayoutDocument, LayoutProvider, genUUID, EditManager } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import type { BoxData, BoxRole } from 'layout-element/react';
import type { InsertMode } from 'layout-element/react';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import { ColorRegistry, FontLoader } from 'layout-element';
import { DocumentSettingDialog } from '@/components/editor/document-setting-dialog';
import type { ColumnSetting } from '@/components/editor/column-setting-dialog';
import type { TextStyleSetting, ParagraphStyleSetting } from '@/components/editor/text-style-dialog';
import {
  DEFAULT_TEXT_STYLE_SETTING,
  DEFAULT_PARAGRAPH_STYLE_SETTING,
} from '@/components/editor/text-style-dialog';
import { EditorSidebar } from '@/components/editor/editor-sidebar';
import { Separator } from '../ui/separator';

const INITIAL_CONTAINER_SIZE = { width: 0, height: 0 };
const PADDING = 32;
const MM_TO_PX = 3.7795275591;

const PROTECTED_ROLES: ReadonlySet<BoxRole> = new Set(['ad', 'header']);

type LayoutEditorRole = 'layout' | 'template' | 'header' | 'ad';

type EditorMode = 'normal' | 'layout' | 'text';

type DrawTool = 'box' | 'title' | 'body' | 'image' | null;

const isBoxData = (child: BoxData[] | unknown): child is BoxData[] =>
  Array.isArray(child);

const setBoxLockDeep = (box: BoxData, lock: boolean): BoxData => {
  const next: BoxData = { ...box };
  if (lock) {
    next.lock = true;
  } else {
    delete next.lock;
  }
  if (isBoxData(next.children)) {
    next.children = next.children.map((child) => setBoxLockDeep(child, lock));
  }
  return next;
};

const filterByRole = (children: BoxData[], role: BoxRole): BoxData[] =>
  children.filter((child) => child.role === role);

const stripLocksDeep = (children: BoxData[]): BoxData[] =>
  children.map((child) => {
    const next: BoxData = { ...child };
    delete next.lock;
    if (isBoxData(next.children)) {
      next.children = stripLocksDeep(next.children);
    }
    return next;
  });

const findHeaderBoxId = (children: BoxData[]): string | null => {
  for (const child of children) {
    if (child.role === 'header' && child.id) return child.id;
  }
  return null;
};

const applyRoleToDocumentData = (data: DocumentData, role: LayoutEditorRole): DocumentData => {
  const children = Array.isArray(data.children) ? data.children : [];
  const docId = data.id ?? genUUID();
  if (role === 'layout' || role === 'template') {
    return {
      ...data,
      id: docId,
      children: children.map((child) =>
        child.role && PROTECTED_ROLES.has(child.role)
          ? setBoxLockDeep(child, true)
          : setBoxLockDeep(child, false),
      ),
    };
  }
  if (role === 'header') {
    return {
      ...data,
      id: docId,
      children: filterByRole(children, 'header').map((child) => setBoxLockDeep(child, false)),
    };
  }
  return {
    ...data,
    id: docId,
    children: filterByRole(children, 'ad').map((child) => setBoxLockDeep(child, false)),
  };
};

const resolveEditableRootId = (data: DocumentData, role: LayoutEditorRole): string | null => {
  if (role === 'header') {
    const children = Array.isArray(data.children) ? data.children : [];
    return findHeaderBoxId(children) ?? data.id ?? null;
  }
  return data.id ?? null;
};

const extractColumnSetting = (data: DocumentData | null): ColumnSetting => {
  if (!data) return { columnCount: 1, columnWidths: [], gap: 0 };
  const { columns, gap } = data;
  const columnCount = Array.isArray(columns) ? columns.length : columns;
  const columnWidths = Array.isArray(columns) ? columns : [];
  const gapValue = Array.isArray(gap) ? (gap[0] ?? 0) : gap;
  return { columnCount, columnWidths, gap: gapValue };
};

const extractTextStyleSetting = (data: DocumentData | null): TextStyleSetting => ({
  ...DEFAULT_TEXT_STYLE_SETTING,
  ...(data?.textStyle ?? {}),
});

const extractParagraphStyleSetting = (data: DocumentData | null): ParagraphStyleSetting => ({
  ...DEFAULT_PARAGRAPH_STYLE_SETTING,
  ...(data?.paragraphStyle ?? {}),
});

const applyColumnSetting = (data: DocumentData, setting: ColumnSetting): DocumentData => {
  const columns = setting.columnWidths.length > 0 ? setting.columnWidths : setting.columnCount;
  return { ...data, columns, gap: setting.gap };
};

const applyTextStyle = (data: DocumentData, style: TextStyleSetting): DocumentData => ({
  ...data,
  textStyle: { ...style } as TextStyle,
});

const applyParagraphStyle = (data: DocumentData, style: ParagraphStyleSetting): DocumentData => ({
  ...data,
  paragraphStyle: { ...style } as ParagraphStyle,
});

type ZoomMode = 'auto' | 'width' | 'custom';

const ZOOM_SLIDER_MIN = 10;
const ZOOM_SLIDER_MAX = 150;
const ZOOM_SLIDER_STEP = 1;

const SIDEBAR_DEFAULT_WIDTH = 360;
const SIDEBAR_MIN_WIDTH = 320;
const SIDEBAR_MAX_WIDTH = 560;
const RESIZER_WIDTH = 4;
const SIDEBAR_TRANSITION_MS = 200;

type LayoutEditorProps = {
  initialDocumentData: DocumentData;
  onDocumentDataChange: (data: DocumentData) => void;
  role?: LayoutEditorRole;
  className?: string;
};

export function LayoutEditor({
  initialDocumentData,
  onDocumentDataChange,
  role = 'layout',
  className,
}: LayoutEditorProps): React.ReactElement {
  const [documentData, setDocumentData] = React.useState<DocumentData>(() =>
    applyRoleToDocumentData(initialDocumentData, role),
  );
  const width = documentData.width;
  const height = documentData.height;
  const paddingTop = documentData.paddingTop ?? 0;
  const paddingBottom = documentData.paddingBottom ?? 0;
  const paddingLeft = documentData.paddingLeft ?? 0;
  const paddingRight = documentData.paddingRight ?? 0;
  const previewRef = React.useRef<HTMLDivElement>(null);
  const [previewContainerSize, setPreviewContainerSize] = React.useState(INITIAL_CONTAINER_SIZE);
  const [zoomMode, setZoomMode] = React.useState<ZoomMode>('width');
  const [customZoom, setCustomZoom] = React.useState(100);
  const [documentSettingOpen, setDocumentSettingOpen] = React.useState(false);

  const [columnSetting, setColumnSetting] = React.useState<ColumnSetting>(() =>
    extractColumnSetting(documentData),
  );
  const [textStyle, setTextStyle] = React.useState<TextStyleSetting>(() =>
    extractTextStyleSetting(documentData),
  );
  const [paragraphStyle, setParagraphStyle] =
    React.useState<ParagraphStyleSetting>(() => extractParagraphStyleSetting(documentData));

  const [sidebarOpen, setSidebarOpen] = React.useState(true);
  const [sidebarWidth, setSidebarWidth] = React.useState(SIDEBAR_DEFAULT_WIDTH);
  const [sidebarAnimating, setSidebarAnimating] = React.useState(false);

  const editManager = React.useRef(EditManager.getInstance());

  const [editorMode, setEditorMode] = React.useState<EditorMode>('normal');
  const [drawTool, setDrawTool] = React.useState<DrawTool>(null);
  const [ctrlPressed, setCtrlPressed] = React.useState(false);

  React.useEffect(() => {
    const manager = editManager.current;
    manager.layoutEditMode = editorMode === 'layout';
    manager.textEditMode = editorMode === 'text';
  }, [editorMode]);

  /**
   * 텍스트 편집 모드 활성 시 role/id 필터가 비어있으면 모든 paragraph가
   * 비활성화된다 ("모두 허용하지 않음 규칙"). LayoutEditor는 role/id 기반
   * 제한 없이 텍스트 편집을 허용하므로, mount 시 `null`로 초기화하여
   * 모든 role의 paragraph를 편집 가능 상태로 둔다.
   */
  React.useEffect(() => {
    const manager = editManager.current;
    manager.setEditableTextRoles(null);
    return () => {
      manager.setEditableTextRoles(null);
    };
  }, []);

  React.useEffect(() => {
    const rootId = resolveEditableRootId(documentData, role);
    editManager.current.setEditableRootId(rootId);
  }, [documentData, role]);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Control' && !ctrlPressed) setCtrlPressed(true);
    };
    const handleKeyUp = (e: KeyboardEvent): void => {
      if (e.key === 'Control') setCtrlPressed(false);
    };
    const handleBlur = (): void => setCtrlPressed(false);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [ctrlPressed]);

  React.useEffect(() => {
    const manager = editManager.current;
    if (!drawTool) {
      manager.insertMode = null;
      return;
    }
    const drawToolToInsertType: Record<Exclude<DrawTool, null>, InsertMode['type']> = {
      box: 'box',
      title: 'text',
      body: 'paragraph',
      image: 'image',
    };
    const position = ctrlPressed ? 'absolute' : 'static';
    manager.insertMode = { type: drawToolToInsertType[drawTool], position };
  }, [drawTool, ctrlPressed]);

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

  /**
   * CSS `transform: scale(previewScale)`이 적용된 환경에서 mouse clientX/Y가
   * 변환된 픽셀 단위로 들어오므로, `EditManager`의 `screenPxToMm`/`screenDeltaToMm`이
   * `originalPpm * scale`을 사용해 mm을 정확히 환산하도록 보정 계수를 전달한다.
   * 텍스트 편집은 `getBoundingClientRect()`를 사용하므로 scale 보정과 무관.
   */
  React.useEffect(() => {
    editManager.current.setScale(previewScale);
  }, [previewScale]);

  React.useEffect(() => {
    return () => {
      editManager.current.resetScale();
    };
  }, []);

  const displayZoomPercent = React.useMemo(() => {
    if (zoomMode === 'auto') return Math.round(autoFitScale * 100);
    if (zoomMode === 'width') return Math.round(widthFitScale * 100);
    return customZoom;
  }, [zoomMode, autoFitScale, widthFitScale, customZoom]);

  const handleDocumentSettingConfirm = React.useCallback(
    (column: ColumnSetting, text: TextStyleSetting, paragraph: ParagraphStyleSetting): void => {
      setColumnSetting(column);
      setTextStyle(text);
      setParagraphStyle(paragraph);
      let next = applyColumnSetting(documentData, column);
      next = applyTextStyle(next, text);
      next = applyParagraphStyle(next, paragraph);
      setDocumentData(next);
      const emitted: DocumentData = Array.isArray(next.children)
        ? { ...next, children: stripLocksDeep(next.children) }
        : next;
      onDocumentDataChange(emitted);
    },
    [documentData, onDocumentDataChange],
  );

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

  return (
    <div
      data-layout-editor-root
      data-role={role}
      data-layout-edit-mode={editorMode === 'layout'}
      data-text-edit-mode={editorMode === 'text'}
      data-draw-tool={drawTool}
      className={cn('flex-1 flex flex-col min-h-0 rounded-lg border overflow-hidden', className)}
    >
      <div className="flex items-center gap-2 border-b bg-background/95 px-3 py-1.5 backdrop-blur-sm">
        <div className="flex-1" />
        <Separator orientation="vertical" />
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                onClick={() => setDocumentSettingOpen(true)}
                aria-label="문서 설정"
              >
                <Settings2 className="size-3.5 mr-1" />
                문서 설정
              </Button>
            )}
          />
          <TooltipContent>문서 설정</TooltipContent>
        </Tooltip>
        <Separator orientation="vertical" />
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
        <div className="flex w-11 shrink-0 flex-col items-center gap-1 border-r bg-background/95 py-2 backdrop-blur-sm">
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setEditorMode('normal')}
                  className={cn('size-8', editorMode === 'normal' && 'bg-accent text-accent-foreground')}
                  aria-label="노멀 모드"
                  aria-pressed={editorMode === 'normal'}
                >
                  <MousePointer2 className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">노멀 모드</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    setEditorMode('layout');
                    if (drawTool !== null) setDrawTool(null);
                  }}
                  className={cn('size-8', editorMode === 'layout' && 'bg-accent text-accent-foreground')}
                  aria-label="레이아웃 편집 모드"
                  aria-pressed={editorMode === 'layout'}
                >
                  <PencilRuler className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">레이아웃 편집 모드</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    setEditorMode('text');
                    setDrawTool(null);
                  }}
                  className={cn('size-8', editorMode === 'text' && 'bg-accent text-accent-foreground')}
                  aria-label="텍스트 편집 모드"
                  aria-pressed={editorMode === 'text'}
                >
                  <PencilLine className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">텍스트 편집 모드</TooltipContent>
          </Tooltip>

          <Separator className="my-1 w-6" />

          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={editorMode !== 'layout'}
                  onClick={() => setDrawTool((prev) => (prev === 'box' ? null : 'box'))}
                  className={cn('size-8', drawTool === 'box' && 'bg-accent text-accent-foreground')}
                  aria-label="박스 영역 그리기"
                  aria-pressed={drawTool === 'box'}
                >
                  <VectorSquare className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">박스 영역 그리기</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={editorMode !== 'layout'}
                  onClick={() => setDrawTool((prev) => (prev === 'title' ? null : 'title'))}
                  className={cn('size-8', drawTool === 'title' && 'bg-accent text-accent-foreground')}
                  aria-label="제목 영역 그리기"
                  aria-pressed={drawTool === 'title'}
                >
                  <WholeWord className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">제목 영역 그리기</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={editorMode !== 'layout'}
                  onClick={() => setDrawTool((prev) => (prev === 'body' ? null : 'body'))}
                  className={cn('size-8', drawTool === 'body' && 'bg-accent text-accent-foreground')}
                  aria-label="본문 영역 그리기"
                  aria-pressed={drawTool === 'body'}
                >
                  <SquarePilcrow className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">본문 영역 그리기</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={editorMode !== 'layout'}
                  onClick={() => setDrawTool((prev) => (prev === 'image' ? null : 'image'))}
                  className={cn('size-8', drawTool === 'image' && 'bg-accent text-accent-foreground')}
                  aria-label="이미지 영역 그리기"
                  aria-pressed={drawTool === 'image'}
                >
                  <ImagePlus className="size-4" />
                </Button>
              )}
            />
            <TooltipContent side="right">이미지 영역 그리기</TooltipContent>
          </Tooltip>
        </div>
        <div ref={previewRef} className="relative flex-1 min-w-0 min-h-0 bg-muted/90">
          <div className="h-full overflow-auto p-4">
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
                <LayoutProvider>
                  <LayoutDocument data={documentData} />
                </LayoutProvider>
              </div>
            </div>
          </div>

          <div className="absolute right-6 bottom-6 flex items-center gap-1.5 rounded-md border bg-background/95 px-2 py-1 shadow-sm backdrop-blur-sm">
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

      <DocumentSettingDialog
        open={documentSettingOpen}
        onOpenChange={setDocumentSettingOpen}
        columnSetting={columnSetting}
        textStyle={textStyle}
        paragraphStyle={paragraphStyle}
        onConfirm={handleDocumentSettingConfirm}
        pageWidth={width}
        pageHeight={height}
        paddingTop={paddingTop}
        paddingBottom={paddingBottom}
        paddingLeft={paddingLeft}
        paddingRight={paddingRight}
      />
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