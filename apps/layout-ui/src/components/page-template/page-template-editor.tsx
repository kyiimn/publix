import * as React from 'react';
import { cn } from '@/lib/utils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { LayoutDocument } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import { ColorRegistry, FontLoader } from 'layout-element';

const INITIAL_CONTAINER_SIZE = { width: 0, height: 0 };
const PADDING = 32;
const MM_TO_PX = 3.7795275591;

const ZOOM_ITEMS = [
  { value: 'auto', label: '자동' },
  { value: '1', label: '100%' },
  { value: '0.9', label: '90%' },
  { value: '0.8', label: '80%' },
  { value: '0.7', label: '70%' },
  { value: '0.6', label: '60%' },
  { value: '0.5', label: '50%' },
  { value: '0.4', label: '40%' },
  { value: '0.3', label: '30%' },
];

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
};

export function PageTemplateEditor({
  documentData,
  width,
  height,
  emptyMessage = '지면구조를 선택하면 편집 영역이 표시됩니다',
  className,
}: PageTemplateEditorProps): React.ReactElement {
  const previewRef = React.useRef<HTMLDivElement>(null);
  const [previewContainerSize, setPreviewContainerSize] = React.useState(INITIAL_CONTAINER_SIZE);
  const [zoomLevel, setZoomLevel] = React.useState<number | 'auto'>(1);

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

  const previewScale = zoomLevel === 'auto' ? autoFitScale : zoomLevel;

  return (
    <div className={cn('flex-1 flex flex-col min-h-0 rounded-lg border overflow-hidden', className)}>
      <div ref={previewRef} className="relative flex-1 w-full overflow-auto bg-muted/90 p-4">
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
          <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
            {emptyMessage}
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 border-t bg-background/95 px-3 py-1.5 backdrop-blur-sm">
        <div className="flex-1" />
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">확대</span>
          <Select
            value={zoomLevel === 'auto' ? 'auto' : String(zoomLevel)}
            onValueChange={(value) => {
              setZoomLevel(value === 'auto' ? 'auto' : Number(value));
            }}
            items={ZOOM_ITEMS}
          >
            <SelectTrigger className="h-7 w-auto min-w-20 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ZOOM_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}
