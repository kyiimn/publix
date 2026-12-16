import * as React from 'react';
import { cn, Button } from '@publix/ui';
import type { PlaceGunItem, EditManagerEvent } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts/edit-manager-context';
import { PauseIcon, PlayIcon, Trash2Icon, XIcon, GripVerticalIcon, TypeIcon, ImageIcon, BoxesIcon, PaletteIcon, ListTreeIcon } from 'lucide-react';

type PlaceGunPanelProps = {
  /** 추가 CSS 클래스. */
  className?: string;
};

const NEXT_ITEM_BADGE = '다음';
const PANEL_TITLE = 'Place Gun';

/**
 * Place Gun 장전 항목 리스트를 표시하는 floating 패널.
 *
 * 우하단 ZoomBar 위에 떠 있으며, 장전된 항목을 순서대로 보여준다.
 * 맨 위 항목이 "다음으로 쏠 항목"이며 강조 표시된다.
 * 타이틀바에 일시정지/재개 버튼과 비우기 버튼이 있다.
 * 항목은 드래그앤드랍으로 순서를 변경할 수 있고, 각 항목별 삭제 버튼이 있다.
 *
 * `EditManager.placeGunChange` 이벤트를 구독하여 상태를 동기화한다.
 *
 * @param props - {@link PlaceGunPanelProps}
 * @returns Place Gun 패널 JSX. 장전된 항목이 없거나 EditManager가 없으면 `null`.
 *
 * @example
 * ```tsx
 * <PlaceGunPanel />
 * ```
 */
export function PlaceGunPanel({ className }: PlaceGunPanelProps): React.ReactElement | null {
  const manager = useEditManagerContext();
  const [items, setItems] = React.useState<PlaceGunItem[]>(() => manager?.placeGunItems ?? []);
  const [paused, setPaused] = React.useState<boolean>(() => manager?.placeGunPaused ?? false);
  const dragIndexRef = React.useRef<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = React.useState<number | null>(null);

  React.useEffect((): (() => void) => {
    if (!manager) return (): void => { };
    const handlePlaceGunChange = (event: EditManagerEvent): void => {
      const detail = event.placeGunDetail;
      if (!detail) return;
      setItems(detail.items);
      setPaused(detail.paused);
    };
    manager.addEventListener('placeGunChange', handlePlaceGunChange);
    return (): void => {
      manager.removeEventListener('placeGunChange', handlePlaceGunChange);
    };
  }, [manager]);

  const handleTogglePause = React.useCallback((): void => {
    manager?.setPlaceGunPaused(!paused);
  }, [manager, paused]);

  const handleClear = React.useCallback((): void => {
    manager?.unloadPlaceGun();
  }, [manager]);

  const handleRemoveItem = React.useCallback((index: number): void => {
    manager?.removePlaceGunItem(index);
  }, [manager]);

  const handleDragStart = React.useCallback((index: number): void => {
    dragIndexRef.current = index;
  }, []);

  const handleDragOver = React.useCallback((e: React.DragEvent, index: number): void => {
    e.preventDefault();
    if (dragOverIndex !== index) setDragOverIndex(index);
  }, [dragOverIndex]);

  const handleDrop = React.useCallback((e: React.DragEvent, dropIndex: number): void => {
    e.preventDefault();
    e.stopPropagation();
    const fromIndex = dragIndexRef.current;
    dragIndexRef.current = null;
    setDragOverIndex(null);
    if (fromIndex === null || fromIndex === dropIndex) return;
    manager?.reorderPlaceGunItems(fromIndex, dropIndex);
  }, [manager]);

  const handleDragEnd = React.useCallback((): void => {
    dragIndexRef.current = null;
    setDragOverIndex(null);
  }, []);

  if (!manager || items.length === 0) return null;

  return (
    <div
      className={cn(
        'absolute right-6 bottom-20 z-100000 w-64 border bg-card shadow-lg',
        className,
      )}
    >
      <div className="flex items-center justify-between border-b px-3 py-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-foreground">{PANEL_TITLE}</span>
          <span className="bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
            {items.length}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={handleTogglePause}
            aria-label={paused ? '배치 재개' : '배치 일시정지'}
            aria-pressed={paused}
          >
            {paused ? <PlayIcon className="size-3.5" /> : <PauseIcon className="size-3.5" />}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={handleClear}
            aria-label="모든 항목 비우기"
          >
            <Trash2Icon className="size-3.5" />
          </Button>
        </div>
      </div>

      <ul className="max-h-64 overflow-y-auto py-1">
        {items.map((item, index) => {
          const isNext = index === 0;
          const isDragOver = dragOverIndex === index;
          return (
            <li
              key={`${item.sourceId}-${index}`}
              draggable
              onDragStart={(): void => handleDragStart(index)}
              onDragOver={(e: React.DragEvent): void => handleDragOver(e, index)}
              onDrop={(e: React.DragEvent): void => handleDrop(e, index)}
              onDragEnd={handleDragEnd}
              className={cn(
                'group flex items-center gap-1.5 px-2 py-1.5 text-xs',
                isNext && 'bg-primary/5',
                isDragOver && 'border-t-2 border-primary',
              )}
            >
              <GripVerticalIcon className="size-3 shrink-0 cursor-grab text-muted-foreground opacity-0 group-hover:opacity-100" />
              <span className="shrink-0">
                {item.contentType === 'text' ? (
                  <TypeIcon className="size-3.5 text-muted-foreground" />
                ) : item.contentType === 'image' ? (
                  <ImageIcon className="size-3.5 text-muted-foreground" />
                ) : item.contentType === 'element' ? (
                  <BoxesIcon className="size-3.5 text-muted-foreground" />
                ) : item.contentType === 'story' ? (
                  <ListTreeIcon className="size-3.5 text-muted-foreground" />
                ) : (
                  <PaletteIcon className="size-3.5 text-muted-foreground" />
                )}
              </span>
              <span className="flex-1 truncate font-medium text-foreground" title={item.title}>
                {item.title}
              </span>
              {isNext && !paused && (
                <span className="shrink-0 rounded bg-primary/15 px-1 py-0.5 text-[9px] font-semibold text-primary">
                  {NEXT_ITEM_BADGE}
                </span>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-5 shrink-0 opacity-0 group-hover:opacity-100"
                onClick={(): void => handleRemoveItem(index)}
                aria-label={`${item.title} 삭제`}
              >
                <XIcon className="size-3" />
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}