import * as React from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  Button,
  Input,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Label,
} from '@publix/ui';
import { resolveNamedStyle, type NamedStyleDefinition, type NamedStyleType, type ParagraphStyle, type TextStyle } from 'layout-element/react';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { useDocumentResources } from '../../contexts';
import type { ColorOption, FontOption } from '../text-style/text-style';
import { TextStyleCategoryEditor } from '../text-style/text-style-category-editor';
import { TextStylePreviewBox } from '../text-style/text-style-preview-box';
import { applyStylePatch } from '../text-style/use-style-draft-state';
import {
  sanitizePartialStyle,
  styleNamesEqual,
  stylePresetsToDefinitions,
  wouldCreateBasedOnCycle,
} from '../util/layout-editor-utils';

export type NamedStyleDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 현재 문서의 명명 스타일 목록 (`pageData.styles ?? []`) */
  styles: readonly NamedStyleDefinition[];
  /** 스타일 목록 변경 확정 콜백 (다이얼로그 `저장` 시 1회 호출) */
  onStylesChange: (nextStyles: NamedStyleDefinition[]) => void;
  /** 다이얼로그 열릴 때 초기 선택 탭 */
  initialTab?: NamedStyleType;
  /** 다이얼로그 열릴 때 초기 선택 스타일 이름 */
  initialStyleName?: string | null;
};

const NO_BASED_ON = '__none__';
const NO_NEXT_STYLE = '__same__';

const normalizeStyleType = (type?: NamedStyleType): NamedStyleType =>
  type === 'character' ? 'character' : 'paragraph';

const sortStylesForDisplay = (list: readonly NamedStyleDefinition[]): NamedStyleDefinition[] =>
  [...list].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));

const deepEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
};

/** dirty 판별용 의미 동등 비교 — `type`은 `undefined === 'paragraph'`로 정규화한다. */
const namedStylesEqual = (a: readonly NamedStyleDefinition[], b: readonly NamedStyleDefinition[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.name !== y.name) return false;
    if (normalizeStyleType(x.type) !== normalizeStyleType(y.type)) return false;
    if (x.sort !== y.sort) return false;
    if (x.basedOn !== y.basedOn) return false;
    if (x.nextStyle !== y.nextStyle) return false;
    if (!deepEqual(x.textStyle, y.textStyle)) return false;
    if (!deepEqual(x.paragraphStyle, y.paragraphStyle)) return false;
  }
  return true;
};

const suggestNewStyleName = (
  tab: NamedStyleType,
  sameTypeStyles: readonly NamedStyleDefinition[],
): string => {
  const prefix = tab === 'character' ? '새 문자 스타일' : '새 문단 스타일';
  let idx = 1;
  while (sameTypeStyles.some((s) => styleNamesEqual(s.name, `${prefix} ${idx}`))) {
    idx += 1;
  }
  return `${prefix} ${idx}`;
};

/**
 * 인앱 명명 스타일(문단/문자) 관리 다이얼로그 — 2단계(스테이징 → 확정) 편집 모델.
 *
 * 우측 폼에서 편집 후 `적용`을 누르면 좌측 목록(스테이징)에만 반영된다.
 * 하단 `저장`을 눌러야 문서(`DocumentData.styles`)에 확정되며,
 * 확정 전 닫기를 시도하면 미저장 변경 확인창이 뜬다. `초기화`는 어드민 기본
 * 프리셋을 스테이징 상태에만 반영한다.
 */
export const NamedStyleDialog = ({
  open,
  onOpenChange,
  styles,
  onStylesChange,
  initialTab = 'paragraph',
  initialStyleName = null,
}: NamedStyleDialogProps): React.ReactElement => {
  const docResources = useDocumentResources();
  const [activeTab, setActiveTab] = React.useState<NamedStyleType>(initialTab);
  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [fallbackColorOptions, setFallbackColorOptions] = React.useState<ColorOption[]>([]);
  const colorOptions = docResources.hasDocumentContext ? docResources.colorOptions : fallbackColorOptions;
  const [selectedName, setSelectedName] = React.useState<string | null>(null);
  const [isCreating, setIsCreating] = React.useState(false);

  const [draftName, setDraftName] = React.useState('');
  const [draftBasedOn, setDraftBasedOn] = React.useState<string | undefined>(undefined);
  const [draftNextStyle, setDraftNextStyle] = React.useState<string | undefined>(undefined);
  const [draftSort, setDraftSort] = React.useState<string>('');
  const [draftTextStyle, setDraftTextStyle] = React.useState<Partial<TextStyle>>({});
  const [draftParagraphStyle, setDraftParagraphStyle] = React.useState<Partial<ParagraphStyle>>({});
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [loadingAdmin, setLoadingAdmin] = React.useState(false);
  const [stagedStyles, setStagedStyles] = React.useState<NamedStyleDefinition[]>(() => [...styles]);
  const [confirmCloseOpen, setConfirmCloseOpen] = React.useState(false);

  const dirty = !namedStylesEqual(stagedStyles, styles);

  const sameTypeStyles = React.useMemo(
    () => sortStylesForDisplay(stagedStyles.filter((s) => normalizeStyleType(s.type) === activeTab)),
    [stagedStyles, activeTab],
  );

  const loadDraftFromStyle = React.useCallback((def: NamedStyleDefinition | null): void => {
    setErrorMsg(null);
    if (!def) {
      setDraftName('');
      setDraftBasedOn(undefined);
      setDraftNextStyle(undefined);
      setDraftSort('');
      setDraftTextStyle({});
      setDraftParagraphStyle({});
      return;
    }
    setDraftName(def.name);
    setDraftBasedOn(def.basedOn);
    setDraftNextStyle(def.nextStyle);
    setDraftSort(def.sort !== undefined ? String(def.sort) : '');
    setDraftTextStyle({ ...(def.textStyle ?? {}) });
    setDraftParagraphStyle({ ...(def.paragraphStyle ?? {}) });
  }, []);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void EditorResourceRegistry.loadFonts()
      .then((items) => { if (!cancelled) setFontOptions(items); })
      .catch(() => { });
    if (!docResources.hasDocumentContext) {
      void EditorResourceRegistry.loadColors()
        .then((items) => { if (!cancelled) setFallbackColorOptions(items); })
        .catch(() => { });
    }
    return () => { cancelled = true; };
  }, [open, docResources.hasDocumentContext]);

  const wasOpenRef = React.useRef(false);
  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setStagedStyles([...styles]);
    setConfirmCloseOpen(false);
    setActiveTab(initialTab);
    const list = sortStylesForDisplay(styles.filter((s) => normalizeStyleType(s.type) === initialTab));
    const matched = initialStyleName
      ? list.find((s) => styleNamesEqual(s.name, initialStyleName)) ?? null
      : list[0] ?? null;
    setIsCreating(false);
    setSelectedName(matched?.name ?? null);
    loadDraftFromStyle(matched);
  }, [open, initialTab, initialStyleName, styles, loadDraftFromStyle]);

  const handleTabChange = (nextTab: NamedStyleType): void => {
    setActiveTab(nextTab);
    setIsCreating(false);
    const list = sortStylesForDisplay(stagedStyles.filter((s) => normalizeStyleType(s.type) === nextTab));
    const first = list[0] ?? null;
    setSelectedName(first?.name ?? null);
    loadDraftFromStyle(first);
  };

  const handleSelectStyle = (def: NamedStyleDefinition): void => {
    setIsCreating(false);
    setSelectedName(def.name);
    loadDraftFromStyle(def);
  };

  const handleStartCreate = (): void => {
    setIsCreating(true);
    setSelectedName(null);
    setErrorMsg(null);
    setDraftName(suggestNewStyleName(activeTab, sameTypeStyles));
    setDraftBasedOn(undefined);
    setDraftNextStyle(undefined);
    setDraftSort('');
    setDraftTextStyle({});
    setDraftParagraphStyle({});
  };

  const handleDuplicate = (): void => {
    if (!selectedName) return;
    const source = sameTypeStyles.find((s) => s.name === selectedName);
    if (!source) return;
    let copyName = `${source.name} 사본`;
    let idx = 2;
    while (sameTypeStyles.some((s) => styleNamesEqual(s.name, copyName))) {
      copyName = `${source.name} 사본 ${idx}`;
      idx += 1;
    }
    const created: NamedStyleDefinition = {
      name: copyName,
      ...(activeTab === 'character' && { type: 'character' as const }),
      ...(source.sort !== undefined && { sort: source.sort }),
      ...(source.basedOn !== undefined && { basedOn: source.basedOn }),
      ...(activeTab !== 'character' && source.nextStyle !== undefined && { nextStyle: source.nextStyle }),
      ...(source.textStyle && { textStyle: { ...source.textStyle } }),
      ...(activeTab !== 'character' && source.paragraphStyle && { paragraphStyle: { ...source.paragraphStyle } }),
    };
    const nextStyles = [...stagedStyles, created];
    setStagedStyles(nextStyles);
    setIsCreating(false);
    setSelectedName(created.name);
    loadDraftFromStyle(created);
  };

  const handleDelete = (): void => {
    if (!selectedName) return;
    const nextStyles = stagedStyles
      .filter((s) => !(normalizeStyleType(s.type) === activeTab && s.name === selectedName))
      .map((s) => {
        if (normalizeStyleType(s.type) !== activeTab) return s;
        let next = s;
        if (next.basedOn && styleNamesEqual(next.basedOn, selectedName)) {
          const { basedOn: _removed, ...rest } = next;
          next = rest;
        }
        if (next.nextStyle && styleNamesEqual(next.nextStyle, selectedName)) {
          const { nextStyle: _removedNext, ...rest } = next;
          next = rest;
        }
        return next;
      });
    setStagedStyles(nextStyles);
    const remaining = sortStylesForDisplay(nextStyles.filter((s) => normalizeStyleType(s.type) === activeTab));
    const nextSel = remaining[0] ?? null;
    setIsCreating(false);
    setSelectedName(nextSel?.name ?? null);
    loadDraftFromStyle(nextSel);
  };

  const handleApply = (): void => {
    const trimmed = draftName.trim();
    if (!trimmed) {
      setErrorMsg('스타일 이름을 입력하세요.');
      return;
    }
    const duplicate = sameTypeStyles.find((s) => {
      if (!isCreating && selectedName && s.name === selectedName) return false;
      return styleNamesEqual(s.name, trimmed);
    });
    if (duplicate) {
      setErrorMsg(`이미 같은 이름의 스타일('${duplicate.name}')이 존재합니다.`);
      return;
    }

    const parsedSort = draftSort.trim() !== '' && Number.isFinite(Number(draftSort))
      ? Number(draftSort)
      : undefined;
    const cleanTextStyle = sanitizePartialStyle(draftTextStyle as Record<string, unknown>) as Partial<TextStyle> | undefined;
    const cleanParagraphStyle = activeTab !== 'character'
      ? sanitizePartialStyle(draftParagraphStyle as Record<string, unknown>) as Partial<ParagraphStyle> | undefined
      : undefined;

    const nextDef: NamedStyleDefinition = {
      name: trimmed,
      ...(activeTab === 'character' && { type: 'character' as const }),
      ...(parsedSort !== undefined && { sort: parsedSort }),
      ...(draftBasedOn !== undefined && { basedOn: draftBasedOn }),
      ...(activeTab !== 'character' && draftNextStyle !== undefined && { nextStyle: draftNextStyle }),
      ...(cleanTextStyle !== undefined && { textStyle: cleanTextStyle }),
      ...(cleanParagraphStyle !== undefined && { paragraphStyle: cleanParagraphStyle }),
    };

    let nextStyles: NamedStyleDefinition[];
    if (isCreating || !selectedName) {
      nextStyles = [...stagedStyles, nextDef];
    } else {
      const renamed = !styleNamesEqual(selectedName, trimmed);
      nextStyles = stagedStyles.map((s) => {
        if (normalizeStyleType(s.type) !== activeTab) return s;
        if (s.name === selectedName) return nextDef;
        if (renamed) {
          let updated = s;
          if (updated.basedOn && styleNamesEqual(updated.basedOn, selectedName)) {
            updated = { ...updated, basedOn: trimmed };
          }
          if (updated.nextStyle && styleNamesEqual(updated.nextStyle, selectedName)) {
            updated = { ...updated, nextStyle: trimmed };
          }
          return updated;
        }
        return s;
      });
    }

    setErrorMsg(null);
    setStagedStyles(nextStyles);
    setIsCreating(false);
    setSelectedName(nextDef.name);
    loadDraftFromStyle(nextDef);
  };

  const handleLoadAdminDefaults = async (): Promise<void> => {
    setLoadingAdmin(true);
    try {
      const presets = await EditorResourceRegistry.loadStylePresets();
      const adminStyles = stylePresetsToDefinitions(presets);
      setStagedStyles(adminStyles);
      const list = sortStylesForDisplay(adminStyles.filter((s) => normalizeStyleType(s.type) === activeTab));
      const first = list[0] ?? null;
      setIsCreating(false);
      setSelectedName(first?.name ?? null);
      loadDraftFromStyle(first);
    } finally {
      setLoadingAdmin(false);
    }
  };

  const basedOnCandidates = React.useMemo(() => {
    const targetName = isCreating ? draftName.trim() : (selectedName ?? '');
    return sameTypeStyles.filter((s) => {
      if (targetName && wouldCreateBasedOnCycle(s.name, targetName, sameTypeStyles)) {
        return false;
      }
      return true;
    });
  }, [sameTypeStyles, isCreating, draftName, selectedName]);

  const basedOnResolved = React.useMemo(() => {
    if (!draftBasedOn) return null;
    return resolveNamedStyle(draftBasedOn, stagedStyles, activeTab);
  }, [draftBasedOn, stagedStyles, activeTab]);

  const hasSelection = isCreating || selectedName !== null;

  const commit = (): void => {
    onStylesChange(stagedStyles);
    setConfirmCloseOpen(false);
    onOpenChange(false);
  };

  const handleOpenChange = (next: boolean): void => {
    if (!next && dirty) {
      setConfirmCloseOpen(true);
      return;
    }
    onOpenChange(next);
  };

  const handleDiscardAndClose = (): void => {
    setConfirmCloseOpen(false);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange} modal>
        <DialogContent className="sm:max-w-4xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>명명 스타일 관리</DialogTitle>
          </DialogHeader>

          <div className="flex items-center gap-1 border-b pb-2">
            <Button
              type="button"
              size="sm"
              variant={activeTab === 'paragraph' ? 'default' : 'ghost'}
              data-testid="named-style-tab-paragraph"
              onClick={() => handleTabChange('paragraph')}
            >
              문단 스타일
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTab === 'character' ? 'default' : 'ghost'}
              data-testid="named-style-tab-character"
              onClick={() => handleTabChange('character')}
            >
              문자 스타일
            </Button>
          </div>

          <div className="flex flex-1 min-h-0 gap-4 overflow-hidden py-2">
            {/* 좌측 스타일 목록 */}
            <div className="w-56 shrink-0 flex flex-col border rounded-none overflow-hidden">
              <div className="flex items-center gap-1 p-1.5 border-b bg-muted/40">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  data-testid="named-style-create-btn"
                  onClick={handleStartCreate}
                >
                  + 새 스타일
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  data-testid="named-style-duplicate-btn"
                  disabled={!selectedName || isCreating}
                  onClick={handleDuplicate}
                >
                  복제
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs text-destructive"
                  data-testid="named-style-delete-btn"
                  disabled={!selectedName || isCreating}
                  onClick={handleDelete}
                >
                  삭제
                </Button>
              </div>
              <div className="flex-1 overflow-y-auto p-1 space-y-0.5">
                {sameTypeStyles.length === 0 ? (
                  <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                    정의된 스타일이 없습니다.
                  </div>
                ) : (
                  sameTypeStyles.map((def) => {
                    const isSelected = !isCreating && selectedName === def.name;
                    return (
                      <button
                        key={def.name}
                        type="button"
                        data-testid={`named-style-item-${def.name}`}
                        onClick={() => handleSelectStyle(def)}
                        className={`w-full text-left px-2 py-1.5 rounded-none text-xs truncate ${isSelected
                          ? 'bg-primary text-primary-foreground font-medium'
                          : 'hover:bg-muted text-foreground'
                          }`}
                      >
                        {def.name}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* 우측 상세 편집 폼 */}
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto pr-1 space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <Label htmlFor="named-style-name" className="text-xs">스타일 이름</Label>
                    <Input
                      id="named-style-name"
                      data-testid="named-style-name-input"
                      value={draftName}
                      disabled={!hasSelection}
                      onChange={(e) => {
                        setDraftName(e.target.value);
                        setErrorMsg(null);
                      }}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="named-style-sort" className="text-xs">정렬 순서</Label>
                    <Input
                      id="named-style-sort"
                      type="number"
                      value={draftSort}
                      disabled={!hasSelection}
                      onChange={(e) => setDraftSort(e.target.value)}
                      placeholder="선택"
                      className="h-8 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">기준 스타일</Label>
                  <Select
                    value={draftBasedOn ?? NO_BASED_ON}
                    disabled={!hasSelection}
                    onValueChange={(v) => setDraftBasedOn(v === NO_BASED_ON || v === null ? undefined : v)}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="[기준 스타일 없음]">
                        {draftBasedOn ?? '[기준 스타일 없음]'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_BASED_ON}>[기준 스타일 없음]</SelectItem>
                      {basedOnCandidates.map((c) => (
                        <SelectItem key={c.name} value={c.name}>{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {activeTab === 'paragraph' && (
                  <div className="space-y-1">
                    <Label className="text-xs">다음 스타일</Label>
                    <Select
                      value={draftNextStyle ?? NO_NEXT_STYLE}
                      disabled={!hasSelection}
                      onValueChange={(v) => setDraftNextStyle(v === NO_NEXT_STYLE || v === null ? undefined : v)}
                    >
                      <SelectTrigger className="h-8 text-xs" data-testid="named-style-next-style-trigger">
                        <SelectValue placeholder="[동일 스타일 유지]">
                          {draftNextStyle ?? '[동일 스타일 유지]'}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_NEXT_STYLE}>[동일 스타일 유지]</SelectItem>
                        {sameTypeStyles.map((c) => (
                          <SelectItem key={c.name} value={c.name}>{c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="border-t pt-2 flex flex-col gap-2">
                  <TextStyleCategoryEditor
                    textStyle={draftTextStyle}
                    paragraphStyle={draftParagraphStyle}
                    onTextStyleChange={(patch) =>
                      setDraftTextStyle((prev) =>
                        applyStylePatch(prev as Record<string, unknown>, patch as Record<string, unknown>) as Partial<TextStyle>,
                      )
                    }
                    onParagraphStyleChange={(patch) =>
                      setDraftParagraphStyle((prev) =>
                        applyStylePatch(prev as Record<string, unknown>, patch as Record<string, unknown>) as Partial<ParagraphStyle>,
                      )
                    }
                    fontOptions={fontOptions}
                    colorOptions={colorOptions}
                    mode={activeTab === 'character' ? 'character' : 'paragraph'}
                    disabled={!hasSelection}
                    allowUnset
                    emptyUndefinedParagraphFields
                    {...(basedOnResolved !== null && {
                      inheritedTextStyle: basedOnResolved.textStyle,
                      inheritedParagraphStyle: basedOnResolved.paragraphStyle,
                    })}
                  />
                  {hasSelection && (
                    <TextStylePreviewBox
                      textStyle={basedOnResolved ? { ...basedOnResolved.textStyle, ...draftTextStyle } : draftTextStyle}
                      paragraphStyle={
                        activeTab === 'character'
                          ? {}
                          : basedOnResolved
                            ? { ...basedOnResolved.paragraphStyle, ...draftParagraphStyle }
                            : draftParagraphStyle
                      }
                      colors={docResources.colors}
                      idPrefix="named-style-preview"
                      className="max-h-52"
                    />
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t pt-2 mt-2">
                {errorMsg && (
                  <p className="text-xs text-destructive flex-1" data-testid="named-style-error">
                    {errorMsg}
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  data-testid="named-style-apply-btn"
                  disabled={!hasSelection}
                  onClick={handleApply}
                >
                  적용
                </Button>
              </div>
            </div>
          </div>

          <DialogFooter className="border-t pt-2">
            <Button
              type="button"
              variant="outline"
              data-testid="named-style-load-admin-btn"
              disabled={loadingAdmin}
              onClick={() => { void handleLoadAdminDefaults(); }}
              className="mr-auto"
            >
              {loadingAdmin ? '불러오는 중...' : '초기화'}
            </Button>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              닫기
            </Button>
            <Button
              type="button"
              data-testid="named-style-save-btn"
              disabled={!dirty || loadingAdmin}
              onClick={commit}
            >
              저장
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmCloseOpen} onOpenChange={setConfirmCloseOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>저장하지 않은 변경이 있습니다</AlertDialogTitle>
            <AlertDialogDescription>
              적용한 스타일 편집이 문서에 저장되지 않았습니다. 저장하지 않고 닫으시겠습니까?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="named-style-discard-btn"
              onClick={handleDiscardAndClose}
            >
              저장하지 않고 닫기
            </AlertDialogAction>
            <AlertDialogAction data-testid="named-style-confirm-save-btn" onClick={commit}>
              저장
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
