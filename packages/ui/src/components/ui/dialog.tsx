import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "../../lib/utils"

import { Button } from "./button"
import { XIcon } from "lucide-react"
import { useDensity, type UiDensity } from "../../contexts/density-context"

const DialogModalContext = React.createContext<boolean>(true);

function Dialog({ modal = true, ...props }: DialogPrimitive.Root.Props) {
  return (
    <DialogModalContext.Provider value={modal !== false}>
      <DialogPrimitive.Root data-slot="dialog" modal={modal} {...props} />
    </DialogModalContext.Provider>
  );
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-100000 bg-black/40 duration-100 supports-backdrop-filter:backdrop-blur-[2px] data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  showOverlay = true,
  draggable,
  disablePointerDismissal = false,
  density,
  style,
  onPointerDown,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
  /** 백드롭 오버레이 렌더 여부 (기본 true). 비모달 플로팅 다이얼로그는 false로 문서 가림을 방지한다. */
  showOverlay?: boolean
  /** 타이틀 바(`DialogHeader`) 드래그 이동 허용 여부. 기본값은 비모달(`modal={false}`)일 때 true. */
  draggable?: boolean
  /** 밀도 변형 오버라이드. 미지정 시 가장 가까운 DensityProvider(기본 `'default'`)를 따른다. */
  density?: UiDensity
  /**
   * Accepted for API compatibility — pointer dismissal is disabled on the
   * `Dialog` root (`<Dialog disablePointerDismissal>`), which is where
   * Base UI honors this option. Destructured out to keep it off the DOM.
   */
  disablePointerDismissal?: boolean
}) {
  void disablePointerDismissal;
  const isModal = React.useContext(DialogModalContext);
  const resolvedDensity = useDensity(density);
  const canDrag = draggable ?? !isModal;
  const popupRef = React.useRef<HTMLDivElement | null>(null);
  const [dragOffset, setDragOffset] = React.useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = React.useRef(dragOffset);
  dragOffsetRef.current = dragOffset;

  const handlePointerDown: NonNullable<DialogPrimitive.Popup.Props['onPointerDown']> = (
    event,
  ): void => {
    onPointerDown?.(event);
    if (!canDrag || event.button !== 0) return;
    const target = event.target as Element | null;
    if (!target?.closest('[data-slot="dialog-header"]')) return;
    if (target.closest('button, input, textarea, select, [data-slot="dialog-close"]')) return;

    const popup = popupRef.current;
    if (!popup) return;

    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const startOffset = dragOffsetRef.current;
    const rect = popup.getBoundingClientRect();
    const minDx = -rect.left;
    const maxDx = Math.max(-rect.left, window.innerWidth - rect.right);
    const minDy = -rect.top;
    const maxDy = Math.max(-rect.top, window.innerHeight - rect.bottom);

    const handleMove = (moveEvent: PointerEvent): void => {
      const rawDx = moveEvent.clientX - startX;
      const rawDy = moveEvent.clientY - startY;
      const clampedDx = Math.min(Math.max(rawDx, minDx), maxDx);
      const clampedDy = Math.min(Math.max(rawDy, minDy), maxDy);
      setDragOffset({
        x: startOffset.x + clampedDx,
        y: startOffset.y + clampedDy,
      });
    };

    const handleUp = (): void => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const hasOffset = dragOffset.x !== 0 || dragOffset.y !== 0;
  const dragPosStyle: React.CSSProperties | undefined = hasOffset
    ? {
        left: `calc(50% + ${dragOffset.x}px)`,
        top: `calc(50% + ${dragOffset.y}px)`,
      }
    : undefined;
  const mergedStyle: DialogPrimitive.Popup.Props['style'] =
    dragPosStyle === undefined
      ? style
      : typeof style === 'function'
        ? (state) => ({ ...style(state), ...dragPosStyle })
        : { ...style, ...dragPosStyle };

  return (
    <DialogPortal>
      {showOverlay && <DialogOverlay />}
      <DialogPrimitive.Popup
        ref={popupRef}
        data-slot="dialog-content"
        data-density={resolvedDensity}
        data-draggable={canDrag ? 'true' : undefined}
        style={mergedStyle}
        onPointerDown={handlePointerDown}
        className={cn(
          "fixed top-1/2 left-1/2 z-100000 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-(--dialog-gap) rounded-xl border border-border bg-popover p-(--dialog-p) text-[length:var(--control-font)]/relaxed text-popover-foreground shadow-2xl duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          canDrag && "**:data-[slot=dialog-header]:cursor-move **:data-[slot=dialog-header]:select-none",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-2 right-2"
                size="icon-sm"
              />
            }
          >
            <XIcon
            />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1 text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end *:data-[slot=button]:h-(--control-h) *:data-[slot=button]:px-(--control-px) *:data-[slot=dialog-close]:h-(--control-h) *:data-[slot=dialog-close]:px-(--control-px)",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-heading text-[length:var(--dialog-title-font)] font-semibold tracking-tight text-foreground", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-xs/relaxed text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
