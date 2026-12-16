import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import type { DocumentData, FrameData, TocStyleDefinition } from 'layout-element/react';
import {
  canonicalizeTocStyle,
  extractPlainParagraphText,
  splitInlineContentIntoBlocks,
} from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { TocStyleManagerDialog } from './toc-style-manager-dialog';
import { TocStyleForm, type TocStyleDraft, defaultTocStyleDraft, toTocStyleDraft } from './toc-style-form';

export type TocDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

/**
 * 포커스된 프레임이 "비어 있고 스토리 할당이 없는" 프레임일 때만 목차 배치 대상으로
 * 사용한다 — 본문 문단이 남아 있는 프레임이 목차 스토리에 흡수되지 않게 하는 게이트다.
 * 그 외에는 대상을 생략해 EditManager가 Place Gun 배치를 장전하게 둔다.
 */
export const resolveTocPlacedTargetFrameId = (
  pageData: DocumentData | undefined,
  focusedFrameId: string | undefined,
): string | undefined => {
  if (focusedFrameId === undefined || pageData === undefined) return undefined;
  const claimedByStory = (pageData.stories ?? []).some((s) => s.textFrameIds?.includes(focusedFrameId));
  if (claimedByStory) return undefined;
  const hasPlainContent = (frames: readonly FrameData[]): boolean =>
    frames.some((frame) => {
      const ch = frame.children;
      if (ch === undefined) return false;
      if (Array.isArray(ch)) return hasPlainContent(ch);
      if (ch.type === 'text-frame') {
        return ch.id === focusedFrameId && splitInlineContentIntoBlocks(ch.content).some(
          (block) => extractPlainParagraphText(block).trim().length > 0,
        );
      }
      if (ch.type === 'table') {
        return (ch.children ?? []).some((row) =>
          (row.children ?? []).some((cell) => cell.children !== undefined && hasPlainContent(cell.children)),
        );
      }
      return false;
    });
  const onPage = (pageData.pages ?? []).some((p) => p.children !== undefined && hasPlainContent(p.children));
  return onPage ? undefined : focusedFrameId;
};

export const TocDialog: React.FC<TocDialogProps> = ({ open, onOpenChange, pageData }) => {
  const formId = React.useId();
  const editManager = useEditManagerContext();
  const tocStyles = pageData?.tocStyles ?? [];
  const tocStylesRef = React.useRef(tocStyles);
  tocStylesRef.current = tocStyles;

  const [selectedStyleId, setSelectedStyleId] = React.useState('');
  const [managerOpen, setManagerOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<TocStyleDraft>(defaultTocStyleDraft());
  const inlineNewIdRef = React.useRef<string>('');

  React.useEffect(() => {
    if (!open) return;
    const firstStyle = tocStyles[0];
    if (!firstStyle) {
      if (selectedStyleId !== '') setSelectedStyleId('');
      if (inlineNewIdRef.current === '') inlineNewIdRef.current = `toc-${crypto.randomUUID()}`;
    } else if (!tocStyles.some((s) => s.id === selectedStyleId)) {
      setSelectedStyleId(firstStyle.id);
    }
  }, [open, tocStyles, selectedStyleId]);

  const selectedStyle = tocStyles.find((s) => s.id === selectedStyleId);
  const isCreatingInline = tocStyles.length === 0;

  React.useEffect(() => {
    if (!open) return;
    const style = tocStylesRef.current.find((s) => s.id === selectedStyleId);
    if (style) {
      setDraft(toTocStyleDraft(style));
    } else if (tocStylesRef.current.length === 0) {
      inlineNewIdRef.current = `toc-${crypto.randomUUID()}`;
      setDraft(defaultTocStyleDraft());
    }
  }, [open, selectedStyleId]);

  const styleItems = React.useMemo(
    () => tocStyles.map((s) => ({ value: s.id, label: s.name })),
    [tocStyles],
  );

  const buildCanonicalStyle = (): TocStyleDefinition | null => {
    const trimmedName = draft.name.trim();
    if (trimmedName.length === 0 || draft.entries.length === 0) return null;
    const id = selectedStyle?.id ?? (inlineNewIdRef.current || `toc-${crypto.randomUUID()}`);
    return canonicalizeTocStyle({ id, ...draft, name: trimmedName });
  };

  const canSaveOrConfirm = isCreatingInline
    ? draft.name.trim().length > 0 && draft.entries.length > 0
    : selectedStyle !== undefined && draft.entries.length > 0;

  const handleSaveStyle = (): void => {
    const canonical = buildCanonicalStyle();
    if (!canonical) return;
    editManager?.upsertTocStyle(canonical);
    if (isCreatingInline) {
      setSelectedStyleId(canonical.id);
    }
  };

  const handleConfirm = (): void => {
    const canonical = buildCanonicalStyle();
    if (!canonical) return;
    const target = resolveTocPlacedTargetFrameId(pageData, editManager?.focusedTextFrame?.id);
    // 배치 대상 프레임이 없으면 Place Gun 대기가 되며, 캔버스 클릭 배치를 위해 다이얼로그는 닫는다.
    editManager?.saveTocStyleAndGenerateToc(
      canonical,
      target,
      { placement: target !== undefined ? 'auto' : 'place-gun' },
    );
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle>목차 (Table of Contents)</DialogTitle>
          </DialogHeader>

          <div className="space-y-1.5 py-2 text-xs">
            <div className="flex items-center justify-between gap-1">
              <Label htmlFor={`${formId}-style-select`} className="text-xs">목차 스타일</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setManagerOpen(true)}
              >
                스타일 관리…
              </Button>
            </div>
            {styleItems.length === 0 ? (
              <div className="rounded border border-dashed px-2 py-1.5 text-muted-foreground">
                정의된 목차 스타일이 없습니다. 아래에서 새 스타일을 작성하거나 [스타일 관리…]에서 생성하세요.
              </div>
            ) : (
              <Select
                value={selectedStyleId}
                items={styleItems}
                onValueChange={(v) => setSelectedStyleId(v ?? '')}
              >
                <SelectTrigger id={`${formId}-style-select`} aria-label="목차 스타일">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {styleItems.map((it) => (
                    <SelectItem key={it.value} value={it.value}>
                      {it.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {(selectedStyle !== undefined || isCreatingInline) && (
            <TocStyleForm
              value={draft}
              onChange={setDraft}
              pageData={pageData}
              showName={isCreatingInline}
            />
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button size="sm" variant="outline" disabled={!canSaveOrConfirm} onClick={handleSaveStyle}>
              스타일 저장
            </Button>
            <Button size="sm" disabled={!canSaveOrConfirm} onClick={handleConfirm}>
              확인
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TocStyleManagerDialog open={managerOpen} onOpenChange={setManagerOpen} pageData={pageData} />
    </>
  );
};
