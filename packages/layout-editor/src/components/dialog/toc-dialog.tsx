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
import type { DocumentData, FrameData } from 'layout-element/react';
import { extractPlainParagraphText, splitInlineContentIntoBlocks } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { TocStyleDialog } from './toc-style-dialog';

export type TocDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

/**
 * 포커스된 프레임이 "비어 있고 스토리 할당이 없는" 프레임일 때만 목차 배치 대상으로
 * 사용한다 — 본문 문단이 남아 있는 프레임이 목차 스토리에 흡수되지 않게 하는 게이트다.
 * 그 외에는 대상을 생략해 EditManager가 전용 목차 프레임을 자동 생성하게 둔다.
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
  const editManager = useEditManagerContext();
  const tocStyles = pageData?.tocStyles ?? [];
  const [selectedStyleId, setSelectedStyleId] = React.useState<string>('');
  const [styleDialogMode, setStyleDialogMode] = React.useState<'closed' | 'edit' | 'new'>('closed');

  React.useEffect(() => {
    if (!open) return;
    const firstStyle = tocStyles[0];
    if (!firstStyle) {
      if (selectedStyleId !== '') setSelectedStyleId('');
    } else if (!tocStyles.some((s) => s.id === selectedStyleId)) {
      setSelectedStyleId(firstStyle.id);
    }
  }, [open, tocStyles, selectedStyleId]);

  const styleItems = React.useMemo(
    () => tocStyles.map((s) => ({ value: s.id, label: s.name })),
    [tocStyles],
  );

  const selectedStyle = tocStyles.find((s) => s.id === selectedStyleId);

  const handleGenerate = (): void => {
    if (!selectedStyle) return;
    editManager?.generateToc(selectedStyle.id, resolveTocPlacedTargetFrameId(pageData, editManager?.focusedTextFrame?.id));
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>목차 (Table of Contents)</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <Label className="text-xs">목차 스타일</Label>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    onClick={() => setStyleDialogMode('new')}
                  >
                    새 스타일…
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    disabled={!selectedStyle}
                    onClick={() => setStyleDialogMode('edit')}
                  >
                    편집…
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px] text-destructive"
                    disabled={!selectedStyle}
                    onClick={() => {
                      if (selectedStyle) editManager?.deleteTocStyle(selectedStyle.id);
                    }}
                  >
                    삭제
                  </Button>
                </div>
              </div>
              {styleItems.length === 0 ? (
                <div className="rounded border border-dashed px-2 py-2 text-muted-foreground">
                  정의된 목차 스타일이 없습니다. [새 스타일…]을 눌러 생성하세요.
                </div>
              ) : (
                <Select
                  value={selectedStyleId}
                  items={styleItems}
                  onValueChange={(v) => setSelectedStyleId(v ?? '')}
                >
                  <SelectTrigger>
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
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button size="sm" disabled={!selectedStyle} onClick={handleGenerate}>
              목차 생성
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TocStyleDialog
        open={styleDialogMode !== 'closed'}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setStyleDialogMode('closed');
        }}
        pageData={pageData}
        {...(styleDialogMode === 'edit' && selectedStyle !== undefined && {
          initialStyle: selectedStyle,
        })}
      />
    </>
  );
};
