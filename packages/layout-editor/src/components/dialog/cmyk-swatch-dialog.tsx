import * as React from 'react';
import {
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
import type { CMYKColorSet } from 'layout-element/react';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import {
  cmykByteToPercent,
  cmykPercentToByte,
  colorOptionsToCmykColorSet,
} from '../util/layout-editor-utils';

export type CmykSwatchDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 현재 문서의 CMYK 색상셋 (`pageData.colors ?? {}`) */
  colors: CMYKColorSet;
  /** 색상셋 변경 확정 콜백 (추가/수정/삭제/어드민 동기화 시 호출, 이름 변경 시 renamed 전달) */
  onColorsChange: (nextColors: CMYKColorSet, renamed?: { from: string; to: string }) => void;
};

type CmykPercentState = {
  c: number;
  m: number;
  y: number;
  k: number;
};

const DEFAULT_CMYK_PERCENT: CmykPercentState = { c: 0, m: 0, y: 0, k: 100 };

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

/**
 * 인앱 자유 CMYK 스와치 관리 다이얼로그.
 *
 * 사용자는 0~100% CMYK 슬라이더/수치 입력으로 문서 내 `DocumentData.colors`(내부 0~255)를
 * 직접 추가·수정·삭제할 수 있으며, 필요 시 어드민 기본 색상을 수동으로 불러올 수 있다.
 */
export const CmykSwatchDialog = ({
  open,
  onOpenChange,
  colors,
  onColorsChange,
}: CmykSwatchDialogProps): React.ReactElement => {
  const colorEntries = React.useMemo(() => Object.entries(colors), [colors]);

  const [selectedName, setSelectedName] = React.useState<string | null>(null);
  const [isCreating, setIsCreating] = React.useState(false);
  const [draftName, setDraftName] = React.useState('');
  const [cmykPercent, setCmykPercent] = React.useState<CmykPercentState>(DEFAULT_CMYK_PERCENT);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [loadingAdmin, setLoadingAdmin] = React.useState(false);

  const loadDraft = React.useCallback((name: string | null, set: CMYKColorSet): void => {
    setErrorMsg(null);
    if (!name || !set[name]) {
      setDraftName('');
      setCmykPercent(DEFAULT_CMYK_PERCENT);
      return;
    }
    const cmyk = set[name]!;
    setDraftName(name);
    setCmykPercent({
      c: cmykByteToPercent(cmyk.c),
      m: cmykByteToPercent(cmyk.m),
      y: cmykByteToPercent(cmyk.y),
      k: cmykByteToPercent(cmyk.k),
    });
  }, []);

  const wasOpenRef = React.useRef(false);
  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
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
    loadDraft(name, colors);
  };

  const handleStartCreate = (): void => {
    setIsCreating(true);
    setSelectedName(null);
    setErrorMsg(null);
    let idx = 1;
    while (Object.prototype.hasOwnProperty.call(colors, `CMYK_${idx}`)) {
      idx += 1;
    }
    setDraftName(`CMYK_${idx}`);
    setCmykPercent({ c: 0, m: 0, y: 0, k: 100 });
  };

  const handleDeleteSwatch = (name: string): void => {
    const nextColors: CMYKColorSet = { ...colors };
    delete nextColors[name];
    onColorsChange(nextColors);
    if (selectedName === name) {
      const nextFirst = Object.keys(nextColors)[0] ?? null;
      setIsCreating(false);
      setSelectedName(nextFirst);
      loadDraft(nextFirst, nextColors);
    }
  };

  const handleSave = (): void => {
    const trimmed = draftName.trim();
    if (!trimmed) {
      setErrorMsg('색상 이름을 입력하세요.');
      return;
    }
    if (trimmed === 'default') {
      setErrorMsg("'default'는 예약된 이름이므로 사용할 수 없습니다.");
      return;
    }
    if ((isCreating || trimmed !== selectedName) && Object.prototype.hasOwnProperty.call(colors, trimmed)) {
      setErrorMsg(`이미 같은 이름의 색상('${trimmed}')이 존재합니다.`);
      return;
    }

    const nextCmyk = percentStateToBytes(cmykPercent);

    const nextColors: CMYKColorSet = { ...colors };
    const renamed =
      !isCreating && selectedName && selectedName !== trimmed
        ? { from: selectedName, to: trimmed }
        : undefined;
    if (renamed) {
      delete nextColors[renamed.from];
    }
    nextColors[trimmed] = nextCmyk;

    setErrorMsg(null);
    onColorsChange(nextColors, renamed);
    setIsCreating(false);
    setSelectedName(trimmed);
  };

  const handleLoadAdminDefaults = async (): Promise<void> => {
    setLoadingAdmin(true);
    try {
      const items = await EditorResourceRegistry.loadColors();
      const adminColors = colorOptionsToCmykColorSet(items);
      onColorsChange(adminColors);
      const first = Object.keys(adminColors)[0] ?? null;
      setIsCreating(false);
      setSelectedName(first);
      loadDraft(first, adminColors);
    } finally {
      setLoadingAdmin(false);
    }
  };

  const previewBytes = percentStateToBytes(cmykPercent);
  const previewHex = cmykToHex(previewBytes.c, previewBytes.m, previewBytes.y, previewBytes.k);
  const hasSelection = isCreating || selectedName !== null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
        <DialogHeader className="flex flex-row items-center justify-between gap-2 pr-6">
          <DialogTitle>색상(CMYK 스와치) 관리</DialogTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="cmyk-swatch-load-admin-btn"
            disabled={loadingAdmin}
            onClick={() => { void handleLoadAdminDefaults(); }}
          >
            {loadingAdmin ? '불러오는 중...' : '어드민 기본값 불러오기'}
          </Button>
        </DialogHeader>

        <div className="flex flex-1 min-h-0 gap-4 overflow-hidden py-2">
          {/* 좌측 스와치 목록 */}
          <div className="w-64 shrink-0 flex flex-col border rounded-md overflow-hidden">
            <div className="flex items-center justify-between p-1.5 border-b bg-muted/40">
              <span className="text-xs font-medium text-muted-foreground">
                등록된 색상 ({colorEntries.length})
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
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
                colorEntries.map(([name, cmyk]) => {
                  const isSelected = !isCreating && selectedName === name;
                  const hex = cmykToHex(cmyk.c, cmyk.m, cmyk.y, cmyk.k);
                  return (
                    <div
                      key={name}
                      className={`flex items-center justify-between gap-1 px-1.5 py-1 rounded text-xs ${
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
                          <span className="truncate">{name}</span>
                          <span className="text-[10px] tabular-nums text-muted-foreground truncate">
                            {formatCmykPercentBadge(cmyk)}
                          </span>
                        </span>
                      </button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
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
          <div className="flex-1 overflow-y-auto pr-1 space-y-3">
            {!hasSelection ? (
              <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                편집할 색상을 선택하거나 &apos;+ 새 색상&apos;을 클릭하세요.
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <div
                    className="size-12 shrink-0 border border-border rounded"
                    style={{ backgroundColor: previewHex }}
                    aria-label="CMYK 미리보기"
                  />
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="cmyk-swatch-name" className="text-xs">색상 이름</Label>
                    <Input
                      id="cmyk-swatch-name"
                      data-testid="cmyk-swatch-name-input"
                      value={draftName}
                      onChange={(e) => {
                        setDraftName(e.target.value);
                        setErrorMsg(null);
                      }}
                      placeholder="예: BrandBlue"
                      className="h-8 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-2.5 pt-1">
                  {(
                    [
                      { key: 'c', label: 'Cyan (C)' },
                      { key: 'm', label: 'Magenta (M)' },
                      { key: 'y', label: 'Yellow (Y)' },
                      { key: 'k', label: 'Black (K)' },
                    ] as const
                  ).map(({ key, label }) => (
                    <div key={key} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <Label htmlFor={`cmyk-input-${key}`}>{label}</Label>
                        <span className="tabular-nums text-muted-foreground">{cmykPercent[key]}%</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={cmykPercent[key]}
                          onChange={(e) => setCmykPercent((prev) => ({
                            ...prev,
                            [key]: clampPercent(Number(e.target.value)),
                          }))}
                          className="flex-1"
                        />
                        <Input
                          id={`cmyk-input-${key}`}
                          data-testid={`cmyk-input-${key}`}
                          type="number"
                          min={0}
                          max={100}
                          value={cmykPercent[key]}
                          onChange={(e) => setCmykPercent((prev) => ({
                            ...prev,
                            [key]: clampPercent(Number(e.target.value)),
                          }))}
                          className="w-16 h-7 text-xs text-right tabular-nums"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {errorMsg && (
                  <p className="text-xs text-destructive" data-testid="cmyk-swatch-error">
                    {errorMsg}
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        <DialogFooter className="border-t pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            닫기
          </Button>
          {hasSelection && (
            <Button type="button" data-testid="cmyk-swatch-save-btn" onClick={handleSave}>
              {isCreating ? '색상 추가' : '색상 저장'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
