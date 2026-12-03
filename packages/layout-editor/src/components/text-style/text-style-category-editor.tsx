import * as React from 'react';
import { DEFAULT_FONT_SIZE, type ParagraphStyle, type TextStyle } from 'layout-element/react';
import { Button, TooltipProvider, cn } from '@publix/ui';
import { RotateCcw } from 'lucide-react';
import { useEditorFeatures } from '../features/features-context';
import type {
  ColorOption,
  FontOption,
  PartialParagraphStyle,
  PartialTextStyle,
} from './text-style';
import {
  CharacterAdvancedSection,
  CharacterBasicSection,
  CharacterDecorationSection,
  ParagraphCompositionSection,
  ParagraphListSection,
  ParagraphSpacingSection,
} from './sections';

export type TextStyleCategoryId =
  | 'basic'
  | 'advanced'
  | 'decoration'
  | 'spacing'
  | 'list'
  | 'composition';

type CategoryMeta = {
  id: TextStyleCategoryId;
  label: string;
  scope: 'text' | 'paragraph';
  fields: readonly string[];
};

const CATEGORIES: readonly CategoryMeta[] = [
  {
    id: 'basic',
    label: '기본 문자 서식',
    scope: 'text',
    fields: ['fontFamily', 'fontWeight', 'fontStyle', 'fontSize', 'color'],
  },
  {
    id: 'advanced',
    label: '고급 문자 서식',
    scope: 'text',
    fields: ['letterSpacing', 'widthRatio', 'spaceRatio'],
  },
  {
    id: 'decoration',
    label: '장식선·외곽선',
    scope: 'text',
    fields: ['underline', 'underlineColor', 'breakline', 'breaklineColor', 'outline', 'outlineColor'],
  },
  {
    id: 'spacing',
    label: '들여쓰기·간격',
    scope: 'paragraph',
    fields: [
      'textAlign',
      'verticalAlign',
      'lineGap',
      'leftIndent',
      'rightIndent',
      'firstLineIndent',
      'spaceBefore',
      'spaceAfter',
    ],
  },
  {
    id: 'list',
    label: '글머리·번호',
    scope: 'paragraph',
    fields: ['listStyle'],
  },
  {
    id: 'composition',
    label: '조판·금칙처리',
    scope: 'paragraph',
    fields: ['hangingPunctuation', 'wordWrap'],
  },
];

const countDefinedFields = (
  obj: Record<string, unknown>,
  fields: readonly string[],
): number => {
  let count = 0;
  for (const f of fields) {
    const val = obj[f];
    if (val === undefined) continue;
    if (f === 'listStyle' && (val as { type?: string } | null)?.type === 'none') continue;
    count += 1;
  }
  return count;
};

export type TextStyleCategoryEditorProps = {
  textStyle: PartialTextStyle;
  paragraphStyle: PartialParagraphStyle;
  onTextStyleChange: (patch: PartialTextStyle) => void;
  onParagraphStyleChange: (patch: PartialParagraphStyle) => void;
  fontOptions: FontOption[];
  colorOptions: ColorOption[];
  /** 'character'일 때 문단/목록/조판 카테고리를 좌측 목록에서 완전히 숨긴다 */
  mode?: 'paragraph' | 'character';
  disabled?: boolean;
  paragraphDisabled?: boolean;
  /** true면 undefined(상속/선택안함) 허용 및 카테고리 초기화 버튼 노출 */
  allowUnset?: boolean;
  /** undefined 들여쓰기/간격 필드를 0 대신 빈 값으로 표시 */
  emptyUndefinedParagraphFields?: boolean;
  /** 상단 고정 슬롯 (NamedStyleSelector 배치용) */
  headerSlot?: React.ReactNode;
  /** 상속/기준 스타일 값 힌트 (옵션) */
  inheritedTextStyle?: PartialTextStyle;
  inheritedParagraphStyle?: PartialParagraphStyle;
  fieldErrors?: Record<string, string[]>;
  initialCategory?: TextStyleCategoryId;
  className?: string;
};

/**
 * InDesign Style Options 방식의 계층형 텍스트/문단 스타일 편집기.
 * 좌측 카테고리 목록 + 우측 단일 카테고리 폼으로 구성된다.
 */
export const TextStyleCategoryEditor = ({
  textStyle: ts,
  paragraphStyle: ps,
  onTextStyleChange,
  onParagraphStyleChange,
  fontOptions,
  colorOptions,
  mode = 'paragraph',
  disabled = false,
  paragraphDisabled,
  allowUnset = false,
  emptyUndefinedParagraphFields = false,
  headerSlot,
  inheritedTextStyle,
  inheritedParagraphStyle,
  fieldErrors,
  initialCategory = 'basic',
  className,
}: TextStyleCategoryEditorProps): React.ReactElement => {
  const idPrefix = React.useId();
  const { lists: listsFeatureEnabled } = useEditorFeatures();
  const isParagraphHidden = mode === 'character';
  const isParagraphDisabled = disabled || (paragraphDisabled ?? false);

  const visibleCategories = React.useMemo(
    () =>
      CATEGORIES.filter((cat) => {
        if (isParagraphHidden && cat.scope === 'paragraph') return false;
        if (cat.id === 'list' && !listsFeatureEnabled) return false;
        return true;
      }),
    [isParagraphHidden, listsFeatureEnabled],
  );

  const [activeCategory, setActiveCategory] = React.useState<TextStyleCategoryId>(initialCategory);

  React.useEffect(() => {
    if (!visibleCategories.some((c) => c.id === activeCategory)) {
      setActiveCategory('basic');
    }
  }, [visibleCategories, activeCategory]);

  const effectiveTs = React.useMemo(
    () => (inheritedTextStyle ? { ...inheritedTextStyle, ...ts } : ts),
    [inheritedTextStyle, ts],
  );
  const effectivePs = React.useMemo(
    () => (inheritedParagraphStyle ? { ...inheritedParagraphStyle, ...ps } : ps),
    [inheritedParagraphStyle, ps],
  );

  const activeMeta = visibleCategories.find((c) => c.id === activeCategory) ?? visibleCategories[0]!;
  const baseFontSizeMm = effectiveTs.fontSize ?? DEFAULT_FONT_SIZE;

  const handleResetCategory = React.useCallback((): void => {
    if (activeMeta.scope === 'text') {
      const patch: Record<string, undefined> = {};
      for (const f of activeMeta.fields) patch[f] = undefined;
      onTextStyleChange(patch as PartialTextStyle);
      return;
    }
    const patch: Record<string, undefined> = {};
    for (const f of activeMeta.fields) patch[f] = undefined;
    if (activeMeta.id === 'spacing') {
      patch.lineGapMode = undefined;
    }
    onParagraphStyleChange(patch as PartialParagraphStyle);
  }, [activeMeta, onTextStyleChange, onParagraphStyleChange]);

  const activeDefinedCount = countDefinedFields(
    (activeMeta.scope === 'text' ? ts : ps) as Record<string, unknown>,
    activeMeta.fields,
  );

  const renderCategoryBody = (): React.ReactElement => {
    switch (activeMeta.id) {
      case 'basic':
        return (
          <CharacterBasicSection
            textStyle={effectiveTs}
            onTextStyleChange={onTextStyleChange}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
            disabled={disabled}
            allowUnset={allowUnset}
            idPrefix={`${idPrefix}-basic`}
            {...(fieldErrors !== undefined && { fieldErrors })}
          />
        );
      case 'advanced':
        return (
          <CharacterAdvancedSection
            textStyle={effectiveTs}
            onTextStyleChange={onTextStyleChange}
            disabled={disabled}
            allowUnset={allowUnset}
            idPrefix={`${idPrefix}-adv`}
          />
        );
      case 'decoration':
        return (
          <CharacterDecorationSection
            textStyle={effectiveTs}
            onTextStyleChange={onTextStyleChange}
            colorOptions={colorOptions}
            disabled={disabled}
            allowUnset={allowUnset}
            idPrefix={`${idPrefix}-deco`}
          />
        );
      case 'spacing':
        return (
          <ParagraphSpacingSection
            paragraphStyle={effectivePs}
            onParagraphStyleChange={onParagraphStyleChange}
            baseFontSizeMm={baseFontSizeMm}
            emptyUndefinedParagraphFields={emptyUndefinedParagraphFields}
            disabled={isParagraphDisabled}
            allowUnset={allowUnset}
            idPrefix={`${idPrefix}-spacing`}
          />
        );
      case 'list':
        return (
          <ParagraphListSection
            listStyle={effectivePs.listStyle}
            colorOptions={colorOptions}
            onChange={(nextListStyle: ParagraphStyle['listStyle']): void => {
              onParagraphStyleChange({ listStyle: nextListStyle });
            }}
            disabled={isParagraphDisabled}
            allowUnset={allowUnset}
            idPrefix={`${idPrefix}-list`}
          />
        );
      case 'composition':
        return (
          <ParagraphCompositionSection
            paragraphStyle={effectivePs}
            onParagraphStyleChange={onParagraphStyleChange}
            disabled={isParagraphDisabled}
            allowUnset={allowUnset}
            idPrefix={`${idPrefix}-comp`}
          />
        );
    }
  };

  return (
    <TooltipProvider>
      <div className={cn('flex flex-col gap-3 min-w-0', className)}>
        {headerSlot && (
          <div>
            {headerSlot}
          </div>
        )}

        <div className="flex flex-1 border border-border rounded-none overflow-hidden min-h-60">
          {/* 좌측 카테고리 내비게이션 */}
          <nav
            aria-label="스타일 카테고리"
            className="w-36 shrink-0 border-r border-border bg-muted/30 p-1.5 flex flex-col gap-0.5"
          >
            {visibleCategories.map((cat) => {
              const isSelected = cat.id === activeMeta.id;
              const count = countDefinedFields(
                (cat.scope === 'text' ? ts : ps) as Record<string, unknown>,
                cat.fields,
              );
              const hasCatError =
                fieldErrors !== undefined &&
                cat.fields.some((f) => (fieldErrors[f]?.length ?? 0) > 0);
              return (
                <button
                  key={cat.id}
                  type="button"
                  data-testid={`style-category-${cat.id}`}
                  onClick={() => setActiveCategory(cat.id)}
                  className={cn(
                    'flex items-center justify-between gap-1.5 w-full text-left px-2 py-1.5 rounded-none text-xs transition-colors',
                    isSelected
                      ? 'bg-primary text-primary-foreground font-medium'
                      : 'hover:bg-muted text-foreground',
                  )}
                >
                  <span className="truncate">{cat.label}</span>
                  <span className="flex items-center gap-1 shrink-0">
                    {hasCatError && (
                      <span className="inline-block size-1.5 rounded-full bg-destructive" aria-label="오류 있음" />
                    )}
                    {count > 0 && (
                      <span
                        className={cn(
                          'text-[10px] tabular-nums px-1 rounded-none',
                          isSelected ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground',
                        )}
                      >
                        {count}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* 우측 선택된 카테고리 폼 */}
          <div className="flex-1 min-w-0 p-3 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-1.5">
              <h4 className="text-xs font-semibold text-foreground">{activeMeta.label}</h4>
              {allowUnset && activeDefinedCount > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                  disabled={activeMeta.scope === 'text' ? disabled : isParagraphDisabled}
                  onClick={handleResetCategory}
                  data-testid={`reset-category-${activeMeta.id}`}
                >
                  <RotateCcw className="size-3 mr-1" />
                  카테고리 초기화
                </Button>
              )}
            </div>

            <div className="flex-1 min-w-0">
              {renderCategoryBody()}
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
};
