"use client";

import * as React from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { Slider } from "./slider";
import { cn } from "../../lib/utils";
import { useDensity, type UiDensity } from "../../contexts/density-context";

/**
 * 숫자 입력 + 포커스 시 하단 슬라이더 팝오버.
 *
 * 툴바에서 투명도(0~100%)처럼 작은 숫자 값을 입력하면서
 * 슬라이더로도 조정할 수 있게 한다.
 * 입력에 포커스가 오면 자동으로 팝오버가 열리고,
 * 포커스가 벗어나면 닫힌다.
 *
 * @param value - 현재 값 (0~100 정수)
 * @param onValueChange - 값 변경 콜백
 * @param disabled - 비활성화 여부
 * @param className - 입력에 추가할 클래스
 */
function OpacityInput({
  value,
  onValueChange,
  disabled = false,
  density,
  className,
}: {
  value: number;
  onValueChange: (value: number) => void;
  disabled?: boolean;
  density?: UiDensity;
  className?: string;
}): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const resolvedDensity = useDensity(density);

  const clamp = (v: number): number => Math.min(100, Math.max(0, Math.round(v)));

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        data-slot="opacity-input-trigger"
        data-density={density}
        nativeButton={false}
        className={cn(
          "inline-flex h-(--control-h) w-12 items-center rounded-sm border border-input bg-popover px-1.5 text-[length:var(--control-font)] text-foreground shadow-2xs tabular-nums transition-colors hover:border-foreground/35 dark:bg-background/70",
          "focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
          "disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50",
          className,
        )}
        disabled={disabled}
        render={(props) => (
          <input
            {...props}
            className={cn("text-center", props.className)}
            type="text"
            inputMode="numeric"
            value={value}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (!isNaN(v)) onValueChange(clamp(v));
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp") { e.preventDefault(); onValueChange(clamp(value + 1)); }
              if (e.key === "ArrowDown") { e.preventDefault(); onValueChange(clamp(value - 1)); }
            }}
          />
        )}
      />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner sideOffset={4} align="center" side="bottom">
          <PopoverPrimitive.Popup
            data-slot="opacity-input-popup"
            data-density={resolvedDensity}
            className="z-100000 flex w-36 flex-col gap-2 rounded-lg border border-border bg-popover p-2.5 shadow-xl"
            onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
          >
            <Slider
              min={0}
              max={100}
              step={1}
              value={[value]}
              onValueChange={(v) => {
                const pct = Array.isArray(v) ? v[0] : v;
                if (pct != null) onValueChange(clamp(pct));
              }}
            />
            <span className="text-xs text-muted-foreground text-center tabular-nums">{value}%</span>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export { OpacityInput };