import * as React from 'react';
import { Button, Input } from '@publix/ui';
import type { GuideContextMenuState, GuideDragPreview } from './use-guide-interaction';

type GuideDragPreviewOverlayProps = {
  preview: GuideDragPreview | null;
};

export const GuideDragPreviewOverlay: React.FC<GuideDragPreviewOverlayProps> = ({
  preview,
}) => {
  if (!preview) return null;
  const {
    axis,
    offsetMm,
    pxPerMm,
    bleedLeft,
    bleedRight,
    bleedTop,
    bleedBottom,
    clientX,
    clientY,
    pageRect,
  } = preview;
  const snappedScreenPos = axis === 'x'
    ? pageRect.left + offsetMm * pxPerMm
    : pageRect.top + offsetMm * pxPerMm;

  const bleedLeftPx = bleedLeft * pxPerMm;
  const bleedRightPx = bleedRight * pxPerMm;
  const bleedTopPx = bleedTop * pxPerMm;
  const bleedBottomPx = bleedBottom * pxPerMm;

  const isX = axis === 'x';
  return (
    <div className="pointer-events-none fixed inset-0 z-100000" aria-hidden="true">
      <div
        className="fixed bg-info/80"
        style={
          isX
            ? {
                left: snappedScreenPos,
                top: pageRect.top - bleedTopPx,
                width: 1,
                height: pageRect.height + bleedTopPx + bleedBottomPx,
              }
            : {
                left: pageRect.left - bleedLeftPx,
                top: snappedScreenPos,
                width: pageRect.width + bleedLeftPx + bleedRightPx,
                height: 1,
              }
        }
      />
      <div
        className="fixed rounded bg-foreground px-1.5 py-0.5 text-[11px] font-medium text-background shadow"
        style={{
          left: clientX + 10,
          top: clientY + 10,
        }}
      >
        {axis === 'x' ? 'X' : 'Y'}: {offsetMm.toFixed(2)} mm
      </div>
    </div>
  );
};

type GuideContextMenuPopoverProps = {
  state: GuideContextMenuState | null;
  onClose: () => void;
  onUpdateOffset: (pageId: string, guideId: string, offsetMm: number) => void;
  onToggleLock: (pageId: string, guideId: string) => void;
  onDelete: (pageId: string, guideId: string) => void;
  onClearPage: (pageId: string) => void;
};

export const GuideContextMenuPopover: React.FC<GuideContextMenuPopoverProps> = ({
  state,
  onClose,
  onUpdateOffset,
  onToggleLock,
  onDelete,
  onClearPage,
}) => {
  const [editingOffset, setEditingOffset] = React.useState(false);
  const [inputValue, setInputValue] = React.useState('');

  React.useEffect(() => {
    if (state) {
      setEditingOffset(false);
      setInputValue(String(state.guide.offsetMm));
    }
  }, [state]);

  if (!state) return null;
  const { pageId, guide, clientX, clientY } = state;

  const handleSubmitOffset = (e: React.FormEvent): void => {
    e.preventDefault();
    const parsed = Number.parseFloat(inputValue);
    if (Number.isFinite(parsed)) {
      onUpdateOffset(pageId, guide.id, parsed);
    }
    onClose();
  };

  return (
    <div
      data-guide-context-menu="true"
      className="fixed z-100000 min-w-44 rounded-md border bg-popover p-1 text-popover-foreground shadow-lg"
      style={{ left: clientX, top: clientY }}
    >
      {editingOffset ? (
        <form onSubmit={handleSubmitOffset} className="flex items-center gap-1 p-1">
          <Input
            type="number"
            step="0.1"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            className="h-7 w-24 text-xs"
            autoFocus
          />
          <span className="text-xs text-muted-foreground">mm</span>
          <Button type="submit" size="xs" variant="default">
            적용
          </Button>
        </form>
      ) : (
        <div className="flex flex-col">
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-(--menu-item-px) py-(--menu-item-py) text-[length:var(--control-font)] text-left hover:bg-accent"
            onClick={() => setEditingOffset(true)}
            disabled={guide.locked}
          >
            위치 편집 ({guide.offsetMm} mm)
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-(--menu-item-px) py-(--menu-item-py) text-[length:var(--control-font)] text-left hover:bg-accent"
            onClick={() => {
              onToggleLock(pageId, guide.id);
              onClose();
            }}
          >
            {guide.locked ? '잠금 해제' : '잠금'}
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-(--menu-item-px) py-(--menu-item-py) text-[length:var(--control-font)] text-left text-destructive hover:bg-accent"
            onClick={() => {
              onDelete(pageId, guide.id);
              onClose();
            }}
            disabled={guide.locked}
          >
            가이드선 삭제
          </button>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-(--menu-item-px) py-(--menu-item-py) text-[length:var(--control-font)] text-left text-destructive hover:bg-accent"
            onClick={() => {
              onClearPage(pageId);
              onClose();
            }}
          >
            이 면의 모든 가이드선 지우기
          </button>
        </div>
      )}
    </div>
  );
};
