import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Slider } from '@/components/ui/slider';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Columns3, ALargeSmall, Settings2, MoveHorizontalIcon, ExpandIcon, Columns2Icon } from 'lucide-react';
import { LayoutDocument } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import { ColorRegistry, FontLoader } from 'layout-element';
import {
  ColumnSettingDialog,
  DEFAULT_COLUMN_SETTING,
} from '@/components/page-template/column-setting-dialog';
import type { ColumnSetting } from '@/components/page-template/column-setting-dialog';
import { TextStyleDialog } from '@/components/page-template/text-style-dialog';
import type { TextStyleSetting, ParagraphStyleSetting } from '@/components/page-template/text-style-dialog';

const INITIAL_CONTAINER_SIZE = { width: 0, height: 0 };
const PADDING = 32;
const MM_TO_PX = 3.7795275591;

type ZoomMode = 'auto' | 'width' | 'custom';

const ZOOM_SLIDER_MIN = 10;
const ZOOM_SLIDER_MAX = 150;
const ZOOM_SLIDER_STEP = 1;

type PageTemplateEditorProps = {
  /** 문서 데이터 — null이면 빈 상태 표시 */
  documentData: DocumentData | null;
  /** 문서 너비 (mm) — 스케일 계산용 */
  width?: number | undefined;
  /** 문서 높이 (mm) — 스케일 계산용 */
  height?: number | undefined;
  /** 빈 상태 메시지 */
  emptyMessage?: string;
  /** 추가 className */
  className?: string;
  /** 현재 단 설정 */
  columnSetting: ColumnSetting;
  /** 단 설정 변경 콜백 */
  onColumnSettingChange: (setting: ColumnSetting) => void;
  /** 현재 글자 스타일 설정 */
  textStyle: TextStyleSetting;
  /** 글자 스타일 변경 콜백 */
  onTextStyleChange: (style: TextStyleSetting) => void;
  /** 현재 문단 스타일 설정 */
  paragraphStyle: ParagraphStyleSetting;
  /** 문단 스타일 변경 콜백 */
  onParagraphStyleChange: (style: ParagraphStyleSetting) => void;
  /** 지면구조 상단 패딩 (mm) */
  paddingTop?: number | undefined;
  /** 지면구조 하단 패딩 (mm) */
  paddingBottom?: number | undefined;
  /** 지면구조 좌측 패딩 (mm) */
  paddingLeft?: number | undefined;
  /** 지면구조 우측 패딩 (mm) */
  paddingRight?: number | undefined;
};

export function PageTemplateEditor({
  documentData,
  width,
  height,
  emptyMessage = '지면구조를 선택하면 편집 영역이 표시됩니다',
  className,
  columnSetting,
  onColumnSettingChange,
  textStyle,
  onTextStyleChange,
  paragraphStyle,
  onParagraphStyleChange,
  paddingTop = 0,
  paddingBottom = 0,
  paddingLeft = 0,
  paddingRight = 0,
}: PageTemplateEditorProps): React.ReactElement {
  const previewRef = React.useRef<HTMLDivElement>(null);
  const [previewContainerSize, setPreviewContainerSize] = React.useState(INITIAL_CONTAINER_SIZE);
  const [zoomMode, setZoomMode] = React.useState<ZoomMode>('auto');
  const [customZoom, setCustomZoom] = React.useState(100);
  const [columnSettingOpen, setColumnSettingOpen] = React.useState(false);
  const [textStyleOpen, setTextStyleOpen] = React.useState(false);

  const prevWidthRef = React.useRef(width);
  React.useEffect(() => {
    if (prevWidthRef.current !== width) {
      onColumnSettingChange(DEFAULT_COLUMN_SETTING);
      prevWidthRef.current = width;
    }
  }, [width, onColumnSettingChange]);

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
    window.addEventListener('resize', updateSize);
    return () => { window.removeEventListener('resize', updateSize); };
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

  const canOpenColumnSetting = width !== undefined;

  return (
    <div className={cn('flex-1 flex flex-col min-h-0 rounded-lg border overflow-hidden', className)}>
      {/* 상단 툴바 — 단 설정, 글자 스타일 */}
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
      </div>

      {/* 미리보기 영역 — relative 래퍼가 절대 위치 줌 컨트롤을 스크롤과 무관하게 고정 */}
      <div ref={previewRef} className="relative flex-1 w-full min-h-0 bg-muted/90">
        {/* 스크롤 영역 */}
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

        {/* 줌 컨트롤 — 우측 하단 플로팅 (스크롤 영역 밖에 위치하여 고정) */}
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

      {canOpenColumnSetting && (
        <ColumnSettingDialog
          open={columnSettingOpen}
          onOpenChange={setColumnSettingOpen}
          setting={columnSetting}
          onConfirm={(setting) => {
            onColumnSettingChange(setting);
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
          onTextStyleChange={onTextStyleChange}
          paragraphStyle={paragraphStyle}
          onParagraphStyleChange={onParagraphStyleChange}
        />
      )}
    </div>
  );
}
