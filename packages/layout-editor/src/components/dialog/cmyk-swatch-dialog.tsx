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
  CmykColorPicker,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  Button,
  Input,
  Label,
  cmykToHex,
} from '@publix/ui';
import type { CMYKColorSet, ColorSwatchEntry, MixedInkGroupDef } from 'layout-element/react';
import { ColorResolver } from 'layout-element/engine';
import {
  FORBIDDEN_SWATCH_KEYS,
  cmykByteToPercent,
  cmykPercentToByte,
  collectSwatchDependents,
  isLegacyCmykColor,
  isSystemSwatchName,
  isPlainEqual,
  validateSwatchGraph,
} from '@publix/core';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import {
  mergeAdminColorOptionsIntoCmykColorSet,
  renameSwatchReferencesInColorSet,
  resolveSwatchPreviewCmyk,
} from '../util/layout-editor-utils';

/** 스와치 이름 변경(참조 재기록) 기록. 문서 확정 시 누적 전달된다. */
export type CmykColorRename = { from: string; to: string };

export type CmykSwatchDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 현재 문서의 CMYK 색상셋 (`pageData.colors ?? {}`) — 스테이징의 기준점 */
  colors: CMYKColorSet;
  /** 스테이징된 편집을 문서에 확정하는 콜백. 저장 시 1회 호출되며 이름 변경은 renames로 누적 전달된다. */
  onColorsChange: (nextColors: CMYKColorSet, renames?: CmykColorRename[]) => void;
  /** 선택적 혼합잉크 그룹 목록 — 별색 삭제 시 참조 여부를 차단하는 데 사용된다. */
  mixedInkGroups?: readonly MixedInkGroupDef[];
};

type CmykPercentState = {
  c: number;
  m: number;
  y: number;
  k: number;
};

const DEFAULT_CMYK_PERCENT: CmykPercentState = { c: 0, m: 0, y: 0, k: 100 };

const CMYK_CHANNELS = [
  { key: 'c', label: 'C', endColor: cmykToHex(255, 0, 0, 0) },
  { key: 'm', label: 'M', endColor: cmykToHex(0, 255, 0, 0) },
  { key: 'y', label: 'Y', endColor: cmykToHex(0, 0, 255, 0) },
  { key: 'k', label: 'K', endColor: cmykToHex(0, 0, 0, 255) },
] as const;

const clampPercent = (value: number): number =>
  Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 0)));

const percentStateToBytes = (percent: CmykPercentState): { c: number; m: number; y: number; k: number } => ({
  c: cmykPercentToByte(percent.c),
  m: cmykPercentToByte(percent.m),
  y: cmykPercentToByte(percent.y),
  k: cmykPercentToByte(percent.k),
});

const formatCmykPercentBadge = (cmyk: { c: number; m: number; y: number; k: number }): string =>
  `C ${cmykByteToPercent(cmyk.c)}% · M ${cmykByteToPercent(cmyk.m)}% · Y ${cmykByteToPercent(cmyk.y)}% · K ${cmykByteToPercent(cmyk.k)}%`;

const getSwatchBadgeLabel = (name: string, entry: ColorSwatchEntry | undefined): string | null => {
  if (isSystemSwatchName(name)) return '시스템';
  if (!entry || isLegacyCmykColor(entry)) return null;
  if (entry.kind === 'tint') return '틴트';
  if (entry.kind === 'mixed-ink') return '혼합잉크';
  if (entry.colorModel === 'lab') return 'Lab';
  if (entry.colorType === 'spot') return '별색';
  return null;
};

const isProtectedSwatch = (name: string, entry: ColorSwatchEntry | undefined): boolean => {
  if (isSystemSwatchName(name)) return true;
  if (!entry || isLegacyCmykColor(entry)) return false;
  if (entry.kind !== 'base') return true;
  return entry.colorType !== 'process' || entry.colorModel !== 'cmyk';
};

/**
 * 색상셋의 모든 엔트리(레거시 CMYK, Base Spot/Lab, Tint, Mixed-Ink)가 동일한지
 * 깊은 구조 동등성(`plainEqual`)으로 비교한다.
 */
const cmykColorSetEquals = (a: CMYKColorSet, b: CMYKColorSet): boolean => {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!isPlainEqual(a[key], b[key])) return false;
  }
  return true;
};

/**
 * 인앱 색상(CMYK 스와치) 관리 다이얼로그 — 2단계(스테이징 → 확정) 편집 모델.
 *
 * 우측 편집 폼에서 이름·CMYK를 편집하고 `적용`을 누르면 좌측 목록(스테이징)에만
 * 반영된다. 하단 `저장`을 눌러야 문서(`DocumentData.colors`)에 확정되며,
 * 확정 전 닫기를 시도하면 미저장 변경 확인창이 뜬다.
 */
export const CmykSwatchDialog = ({
  open,
  onOpenChange,
  colors,
  onColorsChange,
  mixedInkGroups,
}: CmykSwatchDialogProps): React.ReactElement => {
  const [stagedColors, setStagedColors] = React.useState<CMYKColorSet>(colors);
  const [renames, setRenames] = React.useState<CmykColorRename[]>([]);
  const [confirmCloseOpen, setConfirmCloseOpen] = React.useState(false);

  const [selectedName, setSelectedName] = React.useState<string | null>(null);
  const [isCreating, setIsCreating] = React.useState(false);
  const [draftName, setDraftName] = React.useState('');
  const [cmykPercent, setCmykPercent] = React.useState<CmykPercentState>(DEFAULT_CMYK_PERCENT);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [loadingAdmin, setLoadingAdmin] = React.useState(false);

  const colorEntries = React.useMemo(() => Object.entries(stagedColors), [stagedColors]);
  const previewResolver = React.useMemo(() => {
    const r = new ColorResolver();
    r.init(stagedColors);
    return r;
  }, [stagedColors]);
  const dirty = !cmykColorSetEquals(stagedColors, colors);

  const loadDraft = React.useCallback((name: string | null, set: CMYKColorSet): void => {
    setErrorMsg(null);
    if (!name || !Object.prototype.hasOwnProperty.call(set, name)) {
      setDraftName('');
      setCmykPercent(DEFAULT_CMYK_PERCENT);
      return;
    }
    const entry = set[name]!;
    const preview = resolveSwatchPreviewCmyk(entry, set);
    setDraftName(name);
    setCmykPercent({
      c: cmykByteToPercent(preview.c),
      m: cmykByteToPercent(preview.m),
      y: cmykByteToPercent(preview.y),
      k: cmykByteToPercent(preview.k),
    });
  }, []);

  const wasOpenRef = React.useRef(false);
  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setStagedColors(colors);
    setRenames([]);
    setConfirmCloseOpen(false);
    const first = Object.keys(colors)[0] ?? null;
    setIsCreating(first === null);
    setSelectedName(first);
    if (first) {
      loadDraft(first, colors);
    } else {
      setDraftName('');
      setCmykPercent(DEFAULT_CMYK_PERCENT);
      setErrorMsg(null);
    }
  }, [open, colors, loadDraft]);

  const handleSelectSwatch = (name: string): void => {
    setIsCreating(false);
    setSelectedName(name);
    loadDraft(name, stagedColors);
  };

  const handleStartCreate = (): void => {
    setIsCreating(true);
    setSelectedName(null);
    setErrorMsg(null);
    let idx = 1;
    while (Object.prototype.hasOwnProperty.call(stagedColors, `CMYK_${idx}`)) {
      idx += 1;
    }
    setDraftName(`CMYK_${idx}`);
    setCmykPercent({ c: 0, m: 0, y: 0, k: 100 });
  };

  const handleApplyDraft = (): void => {
    const editingKey = isCreating ? null : selectedName;
    if (editingKey !== null && isProtectedSwatch(editingKey, stagedColors[editingKey])) {
      setErrorMsg('시스템·별색·Lab·틴트·혼합잉크 스와치는 읽기 전용으로 보호됩니다.');
      return;
    }
    const trimmed = draftName.trim();
    if (!trimmed) {
      setErrorMsg('색상 이름을 입력하세요.');
      return;
    }
    if (trimmed === 'default') {
      setErrorMsg("'default'는 예약된 이름이므로 사용할 수 없습니다.");
      return;
    }
    if (FORBIDDEN_SWATCH_KEYS.has(trimmed)) {
      setErrorMsg(`'${trimmed}'은(는) 사용할 수 없는 예약 키입니다.`);
      return;
    }
    if (isSystemSwatchName(trimmed)) {
      setErrorMsg(`시스템 예약 색상 이름('${trimmed}')은 생성하거나 변경할 수 없습니다.`);
      return;
    }
    if (trimmed !== editingKey && Object.prototype.hasOwnProperty.call(stagedColors, trimmed)) {
      setErrorMsg(`이미 같은 이름의 색상('${trimmed}')이 존재합니다.`);
      return;
    }

    const nextCmyk = percentStateToBytes(cmykPercent);
    let nextStaged: CMYKColorSet = { ...stagedColors };
    const existingEntry = editingKey !== null ? stagedColors[editingKey] : undefined;
    if (editingKey && editingKey !== trimmed) {
      delete nextStaged[editingKey];
      nextStaged = renameSwatchReferencesInColorSet(nextStaged, editingKey, trimmed);
      setRenames((prev) => {
        const next: CmykColorRename[] = [];
        let collapsed = false;
        for (const r of prev) {
          if (r.to === editingKey) {
            collapsed = true;
            if (r.from !== trimmed) {
              next.push({ from: r.from, to: trimmed });
            }
          } else {
            next.push(r);
          }
        }
        if (!collapsed) {
          next.push({ from: editingKey, to: trimmed });
        }
        return next;
      });
    }
    if (
      existingEntry &&
      !isLegacyCmykColor(existingEntry) &&
      existingEntry.kind === 'base' &&
      existingEntry.colorType === 'process' &&
      existingEntry.colorModel === 'cmyk'
    ) {
      nextStaged[trimmed] = { ...existingEntry, cmyk: nextCmyk };
    } else {
      nextStaged[trimmed] = nextCmyk;
    }

    setStagedColors(nextStaged);
    setSelectedName(trimmed);
    setIsCreating(false);
    setErrorMsg(null);
  };

  const handleDeleteSwatch = (name: string): void => {
    if (isSystemSwatchName(name) || name === 'default') {
      setErrorMsg(`시스템 예약 색상('${name}')은 삭제할 수 없습니다.`);
      return;
    }
    const dependents = collectSwatchDependents(name, stagedColors);
    if (dependents.length > 0) {
      setErrorMsg(
        `'${name}'을(를) 참조하는 스와치(${dependents.join(', ')})가 있어 삭제할 수 없습니다.`,
      );
      return;
    }
    const referencingGroups = (mixedInkGroups ?? [])
      .filter((group) => group.inks.some((ink) => ink.type === 'spot' && ink.name === name))
      .map((group) => group.name);
    if (referencingGroups.length > 0) {
      setErrorMsg(
        `'${name}'을(를) 참조하는 혼합잉크 그룹(${referencingGroups.join(', ')})이 있어 삭제할 수 없습니다.`,
      );
      return;
    }
    const nextStaged: CMYKColorSet = { ...stagedColors };
    delete nextStaged[name];
    setStagedColors(nextStaged);
    setRenames((prev) => prev.filter((r) => r.to !== name));
    setErrorMsg(null);
    if (selectedName === name) {
      const nextFirst = Object.keys(nextStaged)[0] ?? null;
      setIsCreating(false);
      setSelectedName(nextFirst);
      loadDraft(nextFirst, nextStaged);
    }
  };

  const handleLoadAdminDefaults = async (): Promise<void> => {
    setLoadingAdmin(true);
    try {
      const items = await EditorResourceRegistry.loadColors();
      const mergedColors = mergeAdminColorOptionsIntoCmykColorSet(items, stagedColors);
      setStagedColors(mergedColors);
      setRenames((prev) =>
        prev.filter((r) => Object.prototype.hasOwnProperty.call(mergedColors, r.to)),
      );
      const first = Object.keys(mergedColors)[0] ?? null;
      setIsCreating(first === null);
      setSelectedName(first);
      if (first) {
        loadDraft(first, mergedColors);
      } else {
        setDraftName('');
        setCmykPercent(DEFAULT_CMYK_PERCENT);
      }
    } finally {
      setLoadingAdmin(false);
    }
  };

  const commit = (): void => {
    const issues = validateSwatchGraph(stagedColors);
    if (issues.length > 0) {
      setErrorMsg(issues[0]?.message ?? '스와치 그래프 검증에 실패했습니다.');
      return;
    }
    onColorsChange(stagedColors, renames.length > 0 ? renames : undefined);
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

  const previewBytes = percentStateToBytes(cmykPercent);
  const previewHex = cmykToHex(previewBytes.c, previewBytes.m, previewBytes.y, previewBytes.k);
  const hasSelection = isCreating || selectedName !== null;
  const isSelectedProtected =
    !isCreating &&
    selectedName !== null &&
    Object.prototype.hasOwnProperty.call(stagedColors, selectedName) &&
    isProtectedSwatch(selectedName, stagedColors[selectedName]!);

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange} modal>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>색상 관리</DialogTitle>
          </DialogHeader>

          <div className="flex flex-1 min-h-0 items-start gap-4 overflow-hidden py-2">
            {/* 좌측 스와치 목록 (스테이징 상태) */}
            <div className="w-64 shrink-0 flex flex-col border rounded-none overflow-hidden max-h-[min(60vh,400px)]">
              <div className="flex items-center justify-between p-1.5 border-b bg-muted/40">
                <span className="text-xs font-medium text-muted-foreground">
                  등록된 색상 ({colorEntries.length})
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="px-2 text-xs"
                  data-testid="cmyk-swatch-new-btn"
                  onClick={handleStartCreate}
                >
                  + 새 색상
                </Button>
              </div>
              <div className="flex-1 overflow-y-auto p-1 space-y-0.5">
                {colorEntries.length === 0 ? (
                  <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                    문서에 등록된 색상이 없습니다.
                  </div>
                ) : (
                  colorEntries.map(([name, entry]) => {
                    const isSelected = !isCreating && selectedName === name;
                    const preview = resolveSwatchPreviewCmyk(entry, stagedColors, new Set(), previewResolver);
                    const hex =
                      name !== 'default'
                        ? (() => {
                            try {
                              return previewResolver.getCSSColor(name);
                            } catch {
                              return cmykToHex(preview.c, preview.m, preview.y, preview.k);
                            }
                          })()
                        : cmykToHex(preview.c, preview.m, preview.y, preview.k);
                    const badge = getSwatchBadgeLabel(name, entry);
                    const protectedEntry = isSystemSwatchName(name);
                    const subLabel =
                      !isLegacyCmykColor(entry) && entry.kind === 'base' && entry.colorModel === 'lab' && entry.lab
                        ? `Lab ${Math.round(entry.lab.l)} / ${Math.round(entry.lab.a)} / ${Math.round(entry.lab.b)}`
                        : formatCmykPercentBadge(preview);
                    return (
                      <div
                        key={name}
                        className={`flex items-center justify-between gap-1 px-1.5 py-1 rounded-none text-xs ${
                          isSelected ? 'bg-primary/10 font-medium' : 'hover:bg-muted'
                        }`}
                      >
                        <button
                          type="button"
                          data-testid={`cmyk-swatch-item-${name}`}
                          onClick={() => handleSelectSwatch(name)}
                          className="flex items-center gap-2 flex-1 min-w-0 text-left"
                        >
                          <span className="inline-block size-4 shrink-0 border border-border rounded-xs"
                            style={{ backgroundColor: hex }}
                          />
                          <span className="flex flex-col min-w-0">
                            <span className="flex items-center gap-1 min-w-0">
                              <span className="truncate">{name}</span>
                              {badge && (
                                <span className="shrink-0 rounded-xs border border-border bg-muted px-1 text-[9px] text-muted-foreground">
                                  {badge}
                                </span>
                              )}
                            </span>
                            <span className="text-[10px] tabular-nums text-muted-foreground truncate">
                              {subLabel}
                            </span>
                          </span>
                        </button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={protectedEntry}
                          className="h-6 px-1.5 text-[11px] text-destructive"
                          data-testid={`cmyk-swatch-delete-${name}`}
                          onClick={() => handleDeleteSwatch(name)}
                        >
                          삭제
                        </Button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 우측 CMYK 편집 폼 */}
            <div className="flex-1 space-y-3">
              {!hasSelection ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                  {errorMsg && (
                    <p className="text-xs text-destructive" data-testid="cmyk-swatch-error">
                      {errorMsg}
                    </p>
                  )}
                  <span>편집할 색상을 선택하거나 &apos;+ 새 색상&apos;을 클릭하세요.</span>
                </div>
              ) : (
                <>
                  {isSelectedProtected && (
                    <div
                      className="rounded-none border border-border bg-muted/60 px-2.5 py-1.5 text-[11px] text-muted-foreground"
                      data-testid="cmyk-swatch-readonly-notice"
                    >
                      이 스와치(별색/Lab/틴트/혼합잉크/시스템)는 읽기 전용으로 보호됩니다.
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="cmyk-swatch-name" className="text-xs">색상 이름</Label>
                    <Input
                      id="cmyk-swatch-name"
                      data-testid="cmyk-swatch-name-input"
                      disabled={isSelectedProtected}
                      value={draftName}
                      onChange={(e) => {
                        setDraftName(e.target.value);
                        setErrorMsg(null);
                      }}
                      placeholder="예: BrandBlue"
                      className="text-xs"
                    />
                  </div>

                  <div className="flex gap-5 pt-1">
                    <CmykColorPicker
                      cyan={previewBytes.c}
                      magenta={previewBytes.m}
                      yellow={previewBytes.y}
                      black={previewBytes.k}
                      onChange={({ cyan, magenta, yellow, black }) => {
                        if (isSelectedProtected) return;
                        setCmykPercent({
                          c: cmykByteToPercent(cyan),
                          m: cmykByteToPercent(magenta),
                          y: cmykByteToPercent(yellow),
                          k: cmykByteToPercent(black),
                        });
                      }}
                    />

                    <div className="min-w-0 flex-1 space-y-3">
                      <div
                        className="h-12 w-full rounded-none border border-border"
                        style={{ backgroundColor: previewHex }}
                        aria-label="CMYK 미리보기"
                      />
                      <div className="space-y-2">
                        {CMYK_CHANNELS.map(({ key, label, endColor }) => (
                          <div
                            key={key}
                            className="grid grid-cols-[1.25rem_minmax(0,1fr)_4rem] items-center gap-2"
                          >
                            <Label htmlFor={`cmyk-input-${key}`} className="text-xs font-semibold">
                              {label}
                            </Label>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              disabled={isSelectedProtected}
                              value={cmykPercent[key]}
                              aria-label={`CMYK ${label} 슬라이더`}
                              onChange={(e) => setCmykPercent((prev) => ({
                                ...prev,
                                [key]: clampPercent(Number(e.target.value)),
                              }))}
                              className="h-1.5 w-full cursor-pointer appearance-none rounded-full border border-black/10 disabled:cursor-not-allowed disabled:opacity-50 [&::-moz-range-thumb]:size-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-foreground [&::-moz-range-thumb]:shadow-sm [&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:shadow-sm"
                              style={{
                                background: `linear-gradient(to right, #ffffff, ${endColor})`,
                              }}
                            />
                            <div className="relative">
                              <Input
                                id={`cmyk-input-${key}`}
                                data-testid={`cmyk-input-${key}`}
                                type="number"
                                min={0}
                                max={100}
                                disabled={isSelectedProtected}
                                value={cmykPercent[key]}
                                onChange={(e) => setCmykPercent((prev) => ({
                                  ...prev,
                                  [key]: clampPercent(Number(e.target.value)),
                                }))}
                                className="pr-5 text-xs text-right tabular-nums"
                              />
                              <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[10px] text-muted-foreground">
                                %
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    {errorMsg && (
                      <p className="text-xs text-destructive flex-1" data-testid="cmyk-swatch-error">
                        {errorMsg}
                      </p>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isSelectedProtected}
                      data-testid="cmyk-swatch-apply-btn"
                      onClick={handleApplyDraft}
                    >
                      적용
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              data-testid="cmyk-swatch-load-admin-btn"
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
              data-testid="cmyk-swatch-save-btn"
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
              적용한 색상 편집이 문서에 저장되지 않았습니다. 저장하지 않고 닫으시겠습니까?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="cmyk-swatch-discard-btn"
              onClick={handleDiscardAndClose}
            >
              저장하지 않고 닫기
            </AlertDialogAction>
            <AlertDialogAction data-testid="cmyk-swatch-confirm-save-btn" onClick={commit}>
              저장
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
