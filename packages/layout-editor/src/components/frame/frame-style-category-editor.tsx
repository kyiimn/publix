import * as React from 'react';
import { Button, TooltipProvider, cn } from '@publix/ui';
import { RotateCcw } from 'lucide-react';
import type { ColorOption } from '../text-style';
import type { LayoutEditorRole } from './frame-role';
import type { FrameDimensions } from '../util/layout-editor-utils';
import {
  buildCategoryResetPatch,
  countFrameCategoryChanges,
  type FrameStyleCategoryId,
  type PartialFrameStyle,
} from './frame-style';
import {
  FrameBorderSection,
  FrameFillOpacitySection,
  FrameLineSection,
  FrameMetaSection,
  FramePaddingSection,
  FrameTransformSection,
} from './sections';

type CategoryMeta = {
  id: FrameStyleCategoryId;
  label: string;
};

const RECT_CATEGORIES: readonly CategoryMeta[] = [
  { id: 'transform', label: '변형·배치' },
  { id: 'padding', label: '안쪽 여백' },
  { id: 'border', label: '테두리·모양' },
  { id: 'fill', label: '배경·투명도' },
  { id: 'meta', label: '속성·레이어' },
];

const LINE_CATEGORIES: readonly CategoryMeta[] = [
  { id: 'transform', label: '변형·배치' },
  { id: 'line', label: '선·화살표' },
  { id: 'fill', label: '투명도' },
  { id: 'meta', label: '속성·레이어' },
];

export type FrameStyleCategoryEditorProps = {
  frameStyle: PartialFrameStyle;
  onFrameStyleChange: (patch: PartialFrameStyle) => void;
  colorOptions: ColorOption[];
  contentType: 'image' | 'text-frame' | 'table' | null | undefined;
  editorRole: LayoutEditorRole | undefined;
  frameCount: number;
  frameDimensions?: FrameDimensions;
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  disabled?: boolean;
  allowUnset?: boolean;
  isMasterEditing?: boolean;
  initialCategory?: FrameStyleCategoryId;
  onResetCategory?: (category: FrameStyleCategoryId) => void;
};

/**
 * InDesign Style Options 방식의 계층형 프레임 속성 편집기.
 * 좌측 카테고리 목록(속성 수 배지 포함) + 우측 단일 카테고리 폼 + 영역 초기화 제공.
 */
export const FrameStyleCategoryEditor = ({
  frameStyle,
  onFrameStyleChange,
  colorOptions,
  contentType,
  editorRole,
  frameCount,
  frameDimensions,
  onFrameDimensionChange,
  disabled = false,
  allowUnset = false,
  isMasterEditing = false,
  initialCategory,
  onResetCategory,
}: FrameStyleCategoryEditorProps): React.ReactElement => {
  const idPrefix = React.useId();
  const isLine = (frameStyle.shape ?? 'rect') === 'line';
  const categories = isLine ? LINE_CATEGORIES : RECT_CATEGORIES;

  const [activeCategory, setActiveCategory] = React.useState<FrameStyleCategoryId>(
    () => initialCategory ?? categories[0]!.id,
  );
  const prevInitialCategoryRef = React.useRef(initialCategory);

  React.useEffect(() => {
    if (prevInitialCategoryRef.current !== initialCategory) {
      prevInitialCategoryRef.current = initialCategory;
      if (initialCategory && categories.some((c) => c.id === initialCategory)) {
        setActiveCategory(initialCategory);
        return;
      }
    }
    if (!categories.some((c) => c.id === activeCategory)) {
      setActiveCategory(categories[0]!.id);
    }
  }, [categories, activeCategory, initialCategory]);

  const activeMeta = categories.find((c) => c.id === activeCategory) ?? categories[0]!;
  const showNullOption = frameCount !== 1;

  const handleReset = (): void => {
    if (disabled) return;
    if (onResetCategory) {
      onResetCategory(activeCategory);
      return;
    }
    onFrameStyleChange(buildCategoryResetPatch(activeCategory));
  };

  return (
    <TooltipProvider>
      <div className="flex flex-1 min-h-[280px] border border-border rounded-none overflow-hidden" data-testid="frame-style-category-editor">
        {/* 좌측 카테고리 내비게이션 */}
        <nav
          aria-label="프레임 속성 카테고리"
          className="w-36 shrink-0 border-r border-border bg-muted/30 p-1.5 flex flex-col gap-0.5"
        >
          {categories.map((cat) => {
            const count = countFrameCategoryChanges(frameStyle, cat.id);
            const selected = cat.id === activeMeta.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                data-testid={`frame-category-tab-${cat.id}`}
                aria-current={selected ? 'page' : undefined}
                className={cn(
                  'flex items-center justify-between gap-1.5 w-full px-2 py-1.5 rounded-none text-left text-xs transition-colors',
                  selected
                    ? 'bg-primary text-primary-foreground font-medium'
                    : 'text-foreground hover:bg-muted',
                )}
              >
                <span className="truncate">{cat.label}</span>
                {count > 0 && (
                  <span
                    className={cn(
                      'shrink-0 rounded-none px-1 text-[10px] tabular-nums',
                      selected
                        ? 'bg-primary-foreground/20 text-primary-foreground'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* 우측 단일 카테고리 편집 영역 */}
        <div className="flex-1 min-w-0 p-3 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-1.5">
            <h4 className="text-xs font-semibold text-foreground">{activeMeta.label}</h4>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              disabled={disabled}
              onClick={handleReset}
              data-testid="frame-category-reset"
            >
              <RotateCcw className="size-3 mr-1" />
              이 영역 초기화
            </Button>
          </div>

          <div className="flex-1 min-w-0">
            {activeMeta.id === 'transform' && (
              <FrameTransformSection
                frameStyle={frameStyle}
                onFrameStyleChange={onFrameStyleChange}
                frameDimensions={frameDimensions}
                onFrameDimensionChange={onFrameDimensionChange}
                disabled={disabled}
                allowUnset={allowUnset}
                showNullOption={showNullOption}
                idPrefix={`${idPrefix}-transform`}
              />
            )}
            {activeMeta.id === 'padding' && (
              <FramePaddingSection
                frameStyle={frameStyle}
                onFrameStyleChange={onFrameStyleChange}
                disabled={disabled}
                allowUnset={allowUnset}
                idPrefix={`${idPrefix}-padding`}
              />
            )}
            {activeMeta.id === 'border' && (
              <FrameBorderSection
                frameStyle={frameStyle}
                onFrameStyleChange={onFrameStyleChange}
                colorOptions={colorOptions}
                disabled={disabled}
                allowUnset={allowUnset}
                idPrefix={`${idPrefix}-border`}
              />
            )}
            {activeMeta.id === 'line' && (
              <FrameLineSection
                frameStyle={frameStyle}
                onFrameStyleChange={onFrameStyleChange}
                colorOptions={colorOptions}
                disabled={disabled}
                allowUnset={allowUnset}
                idPrefix={`${idPrefix}-line`}
              />
            )}
            {activeMeta.id === 'fill' && (
              <FrameFillOpacitySection
                frameStyle={frameStyle}
                onFrameStyleChange={onFrameStyleChange}
                colorOptions={colorOptions}
                disabled={disabled}
                allowUnset={allowUnset}
                idPrefix={`${idPrefix}-fill`}
              />
            )}
            {activeMeta.id === 'meta' && (
              <FrameMetaSection
                frameStyle={frameStyle}
                onFrameStyleChange={onFrameStyleChange}
                contentType={contentType}
                editorRole={editorRole}
                frameCount={frameCount}
                isMasterEditing={isMasterEditing}
                disabled={disabled}
                allowUnset={allowUnset}
                idPrefix={`${idPrefix}-meta`}
              />
            )}
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
};
