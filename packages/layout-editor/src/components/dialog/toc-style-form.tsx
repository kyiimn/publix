import * as React from 'react';
import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  UnitInput,
  cn,
} from '@publix/ui';
import { TOC_SEPARATOR_PRESETS, NORMAL_TAB_CHAR, resolveTocEntryStyle, resolveTocNumberedParagraphs } from 'layout-element/react';
import type {
  DocumentData,
  TocEntryMapping,
  TocEntryStyle,
  TocNumberedParagraphs,
  TocPageNumberPosition,
  TocStyleDefinition,
} from 'layout-element/react';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { encodeTocSeparator, decodeTocSeparator } from '../../lib/separator-encoding';
import { getDocumentStyleItems, NONE_STYLE_VALUE, toOptionalStyleName } from './index-style-options';

export type TocStyleDraft = Omit<TocStyleDefinition, 'id'>;

export type TocStyleFormProps = {
  value: TocStyleDraft;
  onChange: (next: TocStyleDraft) => void;
  pageData?: DocumentData;
  showName?: boolean;
  disabledIncludeBookDocumentsReason?: string;
  /** 북이 열려 있어 includeBookDocuments 체크박스를 활성화할지 여부 */
  includeBookDocumentsEnabled?: boolean;
};

const SAME_AS_SOURCE_VALUE = '__same__';
const DEFAULT_ENTRY_STYLE_VALUE = '__default__';

const TOC_MIN_LEVEL = 1;
const TOC_MAX_LEVEL = 9;
export const DEFAULT_DISABLED_BOOK_DOCUMENTS_REASON = '북이 열려 있지 않아 사용할 수 없습니다';

const SEPARATOR_LABEL_BY_ID: Record<(typeof TOC_SEPARATOR_PRESETS)[number]['id'], string> = {
  tab: '탭',
  rightIndentTab: '우측 들여쓰기 탭',
  emSpace: 'Em 공백',
  enSpace: 'En 공백',
  nonBreakingSpace: '줄바꿈 없는 공백',
};

const TOC_SEPARATOR_ITEMS = TOC_SEPARATOR_PRESETS.map((p) => ({
  value: p.inDesignCode,
  label: `${SEPARATOR_LABEL_BY_ID[p.id]} (${p.inDesignCode})`,
  char: p.char,
}));

const PAGE_NUMBER_POSITION_ITEMS: readonly { value: TocPageNumberPosition; label: string }[] = [
  { value: 'after', label: '항목 뒤' },
  { value: 'before', label: '항목 앞' },
  { value: 'none', label: '번호 없음' },
];

const NUMBERED_PARAGRAPHS_ITEMS: readonly { value: TocNumberedParagraphs; label: string }[] = [
  { value: 'includeFullParagraph', label: '전체 단락 포함' },
  { value: 'includeNumbersOnly', label: '번호만 포함' },
  { value: 'excludeNumbers', label: '번호 제외' },
];

const entryStyleSelectValue = (entryStyle: TocEntryStyle | undefined): string => {
  if (entryStyle === undefined) return DEFAULT_ENTRY_STYLE_VALUE;
  if (entryStyle.type === 'sameAsSource') return SAME_AS_SOURCE_VALUE;
  return entryStyle.styleName;
};

const entryStyleFromSelectValue = (v: string): TocEntryStyle | undefined => {
  if (v === DEFAULT_ENTRY_STYLE_VALUE) return undefined;
  if (v === SAME_AS_SOURCE_VALUE) return { type: 'sameAsSource' };
  return { type: 'named', styleName: v };
};

const setOptionalProp = <T extends Record<string, unknown>, K extends keyof T>(
  obj: T,
  key: K,
  val: T[K] | undefined,
): T => {
  if (val === undefined) {
    const { [key]: _omitted, ...rest } = obj;
    return rest as T;
  }
  return { ...obj, [key]: val };
};

const normalizeEntry = (e: TocEntryMapping): TocEntryMapping => {
  const resolved = resolveTocEntryStyle(e);
  const { entryStyleName: _legacyName, entryStyle: _old, ...rest } = e;
  return resolved === undefined ? rest : { ...rest, entryStyle: resolved };
};

export const toTocStyleDraft = (style: TocStyleDefinition): TocStyleDraft => {
  const { id: _id, includeListNumbering: _legacyNum, ...rest } = style;
  const numberedParagraphs = resolveTocNumberedParagraphs(style);
  return {
    ...rest,
    entries: rest.entries.map(normalizeEntry),
    ...(numberedParagraphs !== 'includeFullParagraph' ? { numberedParagraphs } : {}),
  };
};

export const defaultTocStyleDraft = (): TocStyleDraft => ({
  name: '새 목차 스타일',
  title: '목차',
  entries: [],
  replaceExisting: true,
  createPdfBookmarks: true,
});

export const TocStyleForm: React.FC<TocStyleFormProps> = ({
  value,
  onChange,
  pageData,
  showName,
  disabledIncludeBookDocumentsReason = DEFAULT_DISABLED_BOOK_DOCUMENTS_REASON,
  includeBookDocumentsEnabled = false,
}) => {
  const formId = React.useId();
  const paragraphStyleItems = React.useMemo(
    () => getDocumentStyleItems(pageData, 'paragraph'),
    [pageData],
  );
  const optionalCharacterStyleItems = React.useMemo(
    () => getDocumentStyleItems(pageData, 'character', { includeNone: true, noneLabel: '없음' }),
    [pageData],
  );
  const titleStyleItems = React.useMemo(
    () => getDocumentStyleItems(pageData, 'paragraph', { includeNone: true, noneLabel: '없음 (기본)' }),
    [pageData],
  );

  const includedNames = React.useMemo(
    () => new Set(value.entries.map((e) => e.sourceStyleName)),
    [value.entries],
  );
  const otherStyleItems = React.useMemo(
    () => paragraphStyleItems.filter((it) => !includedNames.has(it.value)),
    [paragraphStyleItems, includedNames],
  );

  const [selectedIndex, setSelectedIndex] = React.useState(0);
  const [otherSelection, setOtherSelection] = React.useState('');
  const [showMoreOptions, setShowMoreOptions] = React.useState(false);

  React.useEffect(() => {
    if (selectedIndex >= value.entries.length) setSelectedIndex(Math.max(0, value.entries.length - 1));
  }, [value.entries.length, selectedIndex]);

  const patchEntry = (index: number, patch: Partial<TocEntryMapping>): void => {
    const entries = value.entries.map((e, i) => {
      if (i !== index) return e;
      let next: TocEntryMapping = { ...e };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) {
          const { [k]: _omitted, ...rest } = next as Record<string, unknown>;
          next = rest as TocEntryMapping;
        } else {
          next = { ...next, [k]: v };
        }
      }
      return next;
    });
    onChange({ ...value, entries });
  };

  const addStyle = (styleName: string): void => {
    if (includedNames.has(styleName)) return;
    const last = value.entries[value.entries.length - 1];
    const level = last === undefined ? TOC_MIN_LEVEL : Math.min(TOC_MAX_LEVEL, last.level + 1);
    const entry: TocEntryMapping = {
      sourceStyleName: styleName,
      level,
      pageNumberPosition: 'after',
      betweenEntryAndNumber: NORMAL_TAB_CHAR,
    };
    onChange({ ...value, entries: [...value.entries, entry] });
    setSelectedIndex(value.entries.length);
    setOtherSelection('');
  };

  const removeEntry = (index: number): void => {
    onChange({ ...value, entries: value.entries.filter((_, i) => i !== index) });
  };

  const selectedEntry = value.entries[selectedIndex];
  const noSelectedEntry = selectedEntry === undefined;

  const entryStyleItems = React.useMemo(() => {
    const items = [
      { value: SAME_AS_SOURCE_VALUE, label: '[같은 스타일]' },
      { value: DEFAULT_ENTRY_STYLE_VALUE, label: '[기본 문단 스타일]' },
      ...paragraphStyleItems,
    ];
    if (selectedEntry?.entryStyle?.type === 'named') {
      const missingName = selectedEntry.entryStyle.styleName;
      if (!items.some((it) => it.value === missingName)) {
        items.push({ value: missingName, label: `${missingName} (누락됨)` });
      }
    }
    return items;
  }, [paragraphStyleItems, selectedEntry?.entryStyle]);

  return (
    <div className="space-y-3 py-2 text-xs">
      {showName === true && (
        <div className="space-y-1">
          <Label htmlFor={`${formId}-name`} className="text-xs">목차 스타일 이름</Label>
          <Input
            id={`${formId}-name`}
            value={value.name}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor={`${formId}-title`} className="text-xs">제목</Label>
          <Input
            id={`${formId}-title`}
            value={value.title}
            onChange={(e) => onChange({ ...value, title: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${formId}-title-style`} className="text-xs">제목 단락 스타일</Label>
          <Select
            value={value.titleStyleName ?? NONE_STYLE_VALUE}
            items={titleStyleItems}
            onValueChange={(v) =>
              onChange(setOptionalProp(value, 'titleStyleName', toOptionalStyleName(v ?? NONE_STYLE_VALUE)))
            }
          >
            <SelectTrigger id={`${formId}-title-style`} aria-label="제목 단락 스타일">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {titleStyleItems.map((it) => (
                <SelectItem key={it.value} value={it.value}>
                  {it.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">포함된 단락 스타일</Label>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded border p-1.5">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">포함됨</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={noSelectedEntry}
                onClick={() => selectedEntry !== undefined && removeEntry(selectedIndex)}
              >
                {'<< 제거'}
              </Button>
            </div>
            <div role="listbox" aria-label="포함된 단락 스타일 목록" className="max-h-36 space-y-0.5 overflow-auto">
              {value.entries.length === 0 ? (
                <div className="px-1 py-2 text-center text-muted-foreground">포함된 스타일 없음</div>
              ) : (
                value.entries.map((entry, index) => (
                  <Button
                    key={`${entry.sourceStyleName}-${index}`}
                    type="button"
                    variant="ghost"
                    role="option"
                    aria-selected={index === selectedIndex}
                    className={cn(
                      'h-auto w-full justify-start rounded px-2 py-1 text-left font-normal',
                      index === selectedIndex && 'bg-accent text-accent-foreground',
                    )}
                    onClick={() => setSelectedIndex(index)}
                  >
                    {entry.sourceStyleName} <span className="text-muted-foreground">(수준 {entry.level})</span>
                  </Button>
                ))
              )}
            </div>
          </div>
          <div className="rounded border p-1.5">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">다른 스타일</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={otherSelection === ''}
                onClick={() => otherSelection !== '' && addStyle(otherSelection)}
              >
                {'추가 >>'}
              </Button>
            </div>
            <div role="listbox" aria-label="다른 스타일 목록" className="max-h-36 space-y-0.5 overflow-auto">
              {paragraphStyleItems.length === 0 ? (
                <div className="px-1 py-2 text-center text-muted-foreground">문서에 단락 스타일이 없습니다</div>
              ) : otherStyleItems.length === 0 ? (
                <div className="px-1 py-2 text-center text-muted-foreground">추가할 스타일 없음</div>
              ) : (
                otherStyleItems.map((it) => (
                  <Button
                    key={it.value}
                    type="button"
                    variant="ghost"
                    role="option"
                    aria-selected={otherSelection === it.value}
                    className={cn(
                      'h-auto w-full justify-start rounded px-2 py-1 text-left font-normal',
                      otherSelection === it.value && 'bg-accent text-accent-foreground',
                    )}
                    onClick={() => setOtherSelection(it.value)}
                    onDoubleClick={() => addStyle(it.value)}
                  >
                    {it.label}
                  </Button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="border-t pt-2">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="gap-1 text-muted-foreground"
          onClick={() => setShowMoreOptions((v) => !v)}
        >
          {showMoreOptions ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          {showMoreOptions ? '옵션 간단히 보기' : '옵션 더 보기'}
        </Button>
        {showMoreOptions && (
          <>
            {noSelectedEntry && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                포함된 단락 스타일을 선택하면 항목별 옵션을 설정할 수 있습니다.
              </p>
            )}
            <div className="mt-2 grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor={`${formId}-entry-style`} className="text-xs">항목 문단 스타일</Label>
                <Select
                  disabled={noSelectedEntry}
                  value={entryStyleSelectValue(selectedEntry?.entryStyle)}
                  items={entryStyleItems}
                  onValueChange={(v) => {
                    if (!v) return;
                    patchEntry(selectedIndex, { entryStyle: entryStyleFromSelectValue(v) });
                  }}
                >
                  <SelectTrigger id={`${formId}-entry-style`} aria-label="항목 문단 스타일">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {entryStyleItems.map((it) => (
                      <SelectItem key={it.value} value={it.value}>
                        {it.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${formId}-level`} className="text-xs">수준</Label>
                <UnitInput
                  id={`${formId}-level`}
                  disabled={noSelectedEntry}
                  value={selectedEntry?.level ?? TOC_MIN_LEVEL}
                  onChange={(e) => {
                    const lvl = Math.max(
                      TOC_MIN_LEVEL,
                      Math.min(TOC_MAX_LEVEL, Number.parseInt(e.target.value, 10) || TOC_MIN_LEVEL),
                    );
                    patchEntry(selectedIndex, { level: lvl });
                  }}
                  step={1}
                  min={TOC_MIN_LEVEL}
                  max={TOC_MAX_LEVEL}
                  showStepButtons2
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${formId}-page-number-pos`} className="text-xs">페이지 번호</Label>
                <Select
                  disabled={noSelectedEntry}
                  value={selectedEntry?.pageNumberPosition ?? 'after'}
                  items={PAGE_NUMBER_POSITION_ITEMS}
                  onValueChange={(v) => {
                    if (!v) return;
                    patchEntry(selectedIndex, { pageNumberPosition: v as TocPageNumberPosition });
                  }}
                >
                  <SelectTrigger id={`${formId}-page-number-pos`} aria-label="페이지 번호">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAGE_NUMBER_POSITION_ITEMS.map((it) => (
                      <SelectItem key={it.value} value={it.value}>
                        {it.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${formId}-page-number-style`} className="text-xs">페이지 번호 문자 스타일</Label>
                <Select
                  disabled={noSelectedEntry}
                  value={selectedEntry?.pageNumberStyleName ?? NONE_STYLE_VALUE}
                  items={optionalCharacterStyleItems}
                  onValueChange={(v) =>
                    patchEntry(selectedIndex, { pageNumberStyleName: toOptionalStyleName(v ?? NONE_STYLE_VALUE) })
                  }
                >
                  <SelectTrigger id={`${formId}-page-number-style`} aria-label="페이지 번호 문자 스타일">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {optionalCharacterStyleItems.map((it) => (
                      <SelectItem key={it.value} value={it.value}>
                        {it.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${formId}-between-entry`} className="text-xs">항목과 번호 사이</Label>
                <Input
                  id={`${formId}-between-entry`}
                  disabled={noSelectedEntry}
                  value={encodeTocSeparator(selectedEntry?.betweenEntryAndNumber ?? NORMAL_TAB_CHAR)}
                  onChange={(e) =>
                    patchEntry(selectedIndex, { betweenEntryAndNumber: decodeTocSeparator(e.target.value) })
                  }
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${formId}-special-char`} className="text-xs">특수문자</Label>
                <Select
                  disabled={noSelectedEntry}
                  value=""
                  items={TOC_SEPARATOR_ITEMS}
                  onValueChange={(v) => {
                    if (!v) return;
                    const preset = TOC_SEPARATOR_ITEMS.find((p) => p.value === v);
                    if (preset) patchEntry(selectedIndex, { betweenEntryAndNumber: preset.char });
                  }}
                >
                  <SelectTrigger id={`${formId}-special-char`} aria-label="특수문자">
                    <SelectValue placeholder="선택" />
                  </SelectTrigger>
                  <SelectContent>
                    {TOC_SEPARATOR_ITEMS.map((p) => (
                      <SelectItem key={p.value} value={p.value}>
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${formId}-between-style`} className="text-xs">구분자 문자 스타일</Label>
                <Select
                  disabled={noSelectedEntry}
                  value={selectedEntry?.betweenStyleName ?? NONE_STYLE_VALUE}
                  items={optionalCharacterStyleItems}
                  onValueChange={(v) =>
                    patchEntry(selectedIndex, { betweenStyleName: toOptionalStyleName(v ?? NONE_STYLE_VALUE) })
                  }
                >
                  <SelectTrigger id={`${formId}-between-style`} aria-label="구분자 문자 스타일">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {optionalCharacterStyleItems.map((it) => (
                      <SelectItem key={it.value} value={it.value}>
                        {it.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="col-span-2 flex items-center gap-2">
                <Checkbox
                  id={`${formId}-sort-alpha`}
                  disabled={noSelectedEntry}
                  checked={selectedEntry?.sortAlphabetically === true}
                  onCheckedChange={(v) => patchEntry(selectedIndex, { sortAlphabetically: v === true })}
                />
                <Label htmlFor={`${formId}-sort-alpha`} className="text-xs font-normal">가나다순 정렬</Label>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 border-t pt-2">
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${formId}-pdf-bookmarks`}
            checked={value.createPdfBookmarks !== false}
            onCheckedChange={(v) => onChange({ ...value, createPdfBookmarks: v === true })}
          />
          <Label htmlFor={`${formId}-pdf-bookmarks`} className="text-xs font-normal">PDF 책갈피 만들기</Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${formId}-replace-existing`}
            checked={value.replaceExisting !== false}
            onCheckedChange={(v) => onChange({ ...value, replaceExisting: v === true })}
          />
          <Label htmlFor={`${formId}-replace-existing`} className="text-xs font-normal">기존 목차 바꾸기</Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${formId}-text-anchors`}
            checked={value.createTextAnchors === true}
            onCheckedChange={(v) => onChange({ ...value, createTextAnchors: v === true })}
          />
          <Label htmlFor={`${formId}-text-anchors`} className="text-xs font-normal">원본 단락에 텍스트 앵커 만들기</Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${formId}-run-in`}
            checked={value.runIn === true}
            onCheckedChange={(v) => onChange({ ...value, runIn: v === true })}
          />
          <Label htmlFor={`${formId}-run-in`} className="text-xs font-normal">한 문단으로 이어 쓰기</Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${formId}-include-hidden`}
            checked={value.includeHidden === true}
            onCheckedChange={(v) => onChange({ ...value, includeHidden: v === true })}
          />
          <Label htmlFor={`${formId}-include-hidden`} className="text-xs font-normal">숨겨진 프레임의 텍스트 포함</Label>
        </div>
        {includeBookDocumentsEnabled ? (
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${formId}-include-book-docs`}
              checked={value.includeBookDocuments === true}
              onCheckedChange={(v) => onChange({ ...value, includeBookDocuments: v === true })}
            />
            <Label htmlFor={`${formId}-include-book-docs`} className="text-xs font-normal">
              북 문서 포함
            </Label>
          </div>
        ) : (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-2" title={disabledIncludeBookDocumentsReason}>
                    <Checkbox
                      id={`${formId}-include-book-docs`}
                      checked={value.includeBookDocuments === true}
                      disabled
                    />
                    <Label htmlFor={`${formId}-include-book-docs`} className="text-xs font-normal text-muted-foreground">
                      북 문서 포함
                    </Label>
                  </div>
                )}
              />
              <TooltipContent>{disabledIncludeBookDocumentsReason}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
        <div className="col-span-2 flex items-center gap-2">
          <Label htmlFor={`${formId}-numbered-paragraphs`} className="shrink-0 text-xs">번호 문단</Label>
          <Select
            value={value.numberedParagraphs ?? 'includeFullParagraph'}
            items={NUMBERED_PARAGRAPHS_ITEMS}
            onValueChange={(v) => {
              if (!v) return;
              onChange({ ...value, numberedParagraphs: v as TocNumberedParagraphs });
            }}
          >
            <SelectTrigger id={`${formId}-numbered-paragraphs`} aria-label="번호 문단">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {NUMBERED_PARAGRAPHS_ITEMS.map((it) => (
                <SelectItem key={it.value} value={it.value}>
                  {it.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
};
