import * as React from 'react';
import {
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
import type { NamedStyleDefinition, NamedStyleType, ParagraphStyle, TextStyle } from 'layout-element/react';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { useDocumentResources } from '../../contexts';
import { TextStylePanel, type ColorOption, type FontOption } from '../text-style/text-style-panel';
import { sanitizePartialStyle, styleNamesEqual, stylePresetsToDefinitions } from '../util/layout-editor-utils';

export type NamedStyleDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 현재 문서의 명명 스타일 목록 (`pageData.styles ?? []`) */
  styles: readonly NamedStyleDefinition[];
  /** 스타일 목록 변경 확정 콜백 (생성/수정/복제/삭제/어드민 동기화 시 호출) */
  onStylesChange: (nextStyles: NamedStyleDefinition[]) => void;
  /** 다이얼로그 열릴 때 초기 선택 탭 */
  initialTab?: NamedStyleType;
  /** 다이얼로그 열릴 때 초기 선택 스타일 이름 */
  initialStyleName?: string | null;
};

const NO_BASED_ON = '__none__';

const normalizeStyleType = (type?: NamedStyleType): NamedStyleType =>
  type === 'character' ? 'character' : 'paragraph';

const sortStylesForDisplay = (list: readonly NamedStyleDefinition[]): NamedStyleDefinition[] =>
  [...list].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));

const wouldCreateBasedOnCycle = (
  candidateParent: string,
  targetName: string,
  sameTypeStyles: readonly NamedStyleDefinition[],
): boolean => {
  if (styleNamesEqual(candidateParent, targetName)) return true;
  const visited = new Set<string>();
  let cur: string | undefined = candidateParent;
  while (cur) {
    const matched = sameTypeStyles.find((s) => styleNamesEqual(s.name, cur!));
    if (!matched) return false;
    if (styleNamesEqual(matched.name, targetName)) return true;
    if (visited.has(matched.name)) return false;
    visited.add(matched.name);
    cur = matched.basedOn;
  }
  return false;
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
 * 인앱 명명 스타일(문단/문자) 관리 다이얼로그.
 *
 * 문서 내 `DocumentData.styles`를 직접 생성·복제·수정·삭제하고,
 * 필요 시 어드민 기본 프리셋을 수동으로 다시 불러올 수 있다.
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
  const [draftSort, setDraftSort] = React.useState<string>('');
  const [draftTextStyle, setDraftTextStyle] = React.useState<Partial<TextStyle>>({});
  const [draftParagraphStyle, setDraftParagraphStyle] = React.useState<Partial<ParagraphStyle>>({});
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [loadingAdmin, setLoadingAdmin] = React.useState(false);

  const sameTypeStyles = React.useMemo(
    () => sortStylesForDisplay(styles.filter((s) => normalizeStyleType(s.type) === activeTab)),
    [styles, activeTab],
  );

  const loadDraftFromStyle = React.useCallback((def: NamedStyleDefinition | null): void => {
    setErrorMsg(null);
    if (!def) {
      setDraftName('');
      setDraftBasedOn(undefined);
      setDraftSort('');
      setDraftTextStyle({});
      setDraftParagraphStyle({});
      return;
    }
    setDraftName(def.name);
    setDraftBasedOn(def.basedOn);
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
    const list = sortStylesForDisplay(styles.filter((s) => normalizeStyleType(s.type) === nextTab));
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
      ...(source.textStyle && { textStyle: { ...source.textStyle } }),
      ...(activeTab !== 'character' && source.paragraphStyle && { paragraphStyle: { ...source.paragraphStyle } }),
    };
    const nextStyles = [...styles, created];
    onStylesChange(nextStyles);
    setIsCreating(false);
    setSelectedName(created.name);
    loadDraftFromStyle(created);
  };

  const handleDelete = (): void => {
    if (!selectedName) return;
    const nextStyles = styles
      .filter((s) => !(normalizeStyleType(s.type) === activeTab && s.name === selectedName))
      .map((s) => {
        if (normalizeStyleType(s.type) === activeTab && s.basedOn && styleNamesEqual(s.basedOn, selectedName)) {
          const { basedOn: _removed, ...rest } = s;
          return rest;
        }
        return s;
      });
    onStylesChange(nextStyles);
    const remaining = sortStylesForDisplay(nextStyles.filter((s) => normalizeStyleType(s.type) === activeTab));
    const nextSel = remaining[0] ?? null;
    setIsCreating(false);
    setSelectedName(nextSel?.name ?? null);
    loadDraftFromStyle(nextSel);
  };

  const handleSave = (): void => {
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
      ...(cleanTextStyle !== undefined && { textStyle: cleanTextStyle }),
      ...(cleanParagraphStyle !== undefined && { paragraphStyle: cleanParagraphStyle }),
    };

    let nextStyles: NamedStyleDefinition[];
    if (isCreating || !selectedName) {
      nextStyles = [...styles, nextDef];
    } else {
      const renamed = !styleNamesEqual(selectedName, trimmed);
      nextStyles = styles.map((s) => {
        if (normalizeStyleType(s.type) !== activeTab) return s;
        if (s.name === selectedName) return nextDef;
        if (renamed && s.basedOn && styleNamesEqual(s.basedOn, selectedName)) {
          return { ...s, basedOn: trimmed };
        }
        return s;
      });
    }

    setErrorMsg(null);
    onStylesChange(nextStyles);
    setIsCreating(false);
    setSelectedName(nextDef.name);
    loadDraftFromStyle(nextDef);
  };

  const handleLoadAdminDefaults = async (): Promise<void> => {
    setLoadingAdmin(true);
    try {
      const presets = await EditorResourceRegistry.loadStylePresets();
      const adminStyles = stylePresetsToDefinitions(presets);
      onStylesChange(adminStyles);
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

  const hasSelection = isCreating || selectedName !== null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="sm:max-w-3xl max-h-[85vh] flex flex-col">
        <DialogHeader className="flex flex-row items-center justify-between gap-2 pr-6">
          <DialogTitle>명명 스타일 관리</DialogTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="named-style-load-admin-btn"
            disabled={loadingAdmin}
            onClick={() => { void handleLoadAdminDefaults(); }}
          >
            {loadingAdmin ? '불러오는 중...' : '어드민 기본값 불러오기'}
          </Button>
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
          <div className="w-56 shrink-0 flex flex-col border rounded-md overflow-hidden">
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
                      className={`w-full text-left px-2 py-1.5 rounded text-xs truncate ${
                        isSelected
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
          <div className="flex-1 overflow-y-auto pr-1 space-y-3">
            {!hasSelection ? (
              <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                편집할 스타일을 선택하거나 &apos;+ 새 스타일&apos;을 클릭하세요.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <Label htmlFor="named-style-name" className="text-xs">스타일 이름</Label>
                    <Input
                      id="named-style-name"
                      data-testid="named-style-name-input"
                      value={draftName}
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
                      onChange={(e) => setDraftSort(e.target.value)}
                      placeholder="선택"
                      className="h-8 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">기준 스타일 (basedOn)</Label>
                  <Select
                    value={draftBasedOn ?? NO_BASED_ON}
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

                {errorMsg && (
                  <p className="text-xs text-destructive" data-testid="named-style-error">
                    {errorMsg}
                  </p>
                )}

                <div className="border-t pt-2">
                  <TextStylePanel
                    textStyle={draftTextStyle}
                    paragraphStyle={draftParagraphStyle}
                    onTextStyleChange={(patch) => setDraftTextStyle((prev) => ({ ...prev, ...patch }))}
                    onParagraphStyleChange={(patch) => setDraftParagraphStyle((prev) => ({ ...prev, ...patch }))}
                    fontOptions={fontOptions}
                    colorOptions={colorOptions}
                    textFrameDisabled={activeTab === 'character'}
                  />
                </div>
              </>
            )}
          </div>
        </div>

        <DialogFooter className="border-t pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            닫기
          </Button>
          {hasSelection && (
            <Button type="button" data-testid="named-style-save-btn" onClick={handleSave}>
              {isCreating ? '스타일 추가' : '스타일 저장'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
