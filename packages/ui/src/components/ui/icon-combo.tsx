"use client";

import * as React from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "../../lib/utils";
import { useDensity, type UiDensity } from "../../contexts/density-context";

/**
 * 아이콘/색상 견본을 선택하기 위한 콤보 컴포넌트.
 *
 * 트리거(버튼)에 현재 선택값의 아이콘/색상 견본을 표시하고,
 * 클릭하면 옵션 그리드가 팝업으로 열린다.
 * 일반 Select는 아이콘 선택에 부적합하므로, 툴바에서
 * 테두리 스타일·색상 등 시각적 옵션을 고를 때 사용한다.
 *
 * 옵션을 선택하면 팝업이 자동으로 닫힌다.
 *
 * `nullable`을 true로 설정하면 "없음" 옵션이 목록 맨 앞에 추가되고,
 * 값으로 null을 허용한다. 색상·배경색처럼 "선택 안 함"이
 * 유효한 상태인 경우에 사용한다.
 *
 * @template T - 옵션 값의 타입 (string 리터럴 등)
 * @param value - 현재 선택된 값 (nullable 시 null 가능)
 * @param onValueChange - 값 변경 콜백 (nullable 시 null 전달 가능)
 * @param options - 선택 가능한 옵션 목록
 * @param nullable - "없음" 선택 가능 여부 (기본값 false)
 * @param nullLabel - "없음" 옵션의 표시 텍스트 (기본값 "없음")
 * @param renderTrigger - 트리거 버튼에 렌더할 콘텐츠 (현재 값의 아이콘/견본)
 * @param renderOption - 팝업 그리드의 각 옵션 셀 (아이콘/견본 + 레이블)
 * @param renderNullTrigger - 값이 null일 때 트리거에 렌더할 콘텐츠 (nullable 시)
 * @param columns - 그리드 열 수 (기본값 3)
 * @param disabled - 비활성화 여부
 * @param className - 추가 클래스
 */
function IconCombo<T extends string>({
  value,
  onValueChange,
  options,
  nullable = false,
  nullLabel = "없음",
  renderTrigger,
  renderOption,
  renderNullTrigger,
  columns = 3,
  disabled = false,
  density,
  className,
}: {
  value: T | null;
  onValueChange: (value: T | null) => void;
  options: ReadonlyArray<{ value: T; label: string }>;
  nullable?: boolean;
  nullLabel?: string;
  renderTrigger: (option: { value: T; label: string }) => React.ReactNode;
  renderOption: (option: { value: T; label: string }, isSelected: boolean) => React.ReactNode;
  renderNullTrigger?: () => React.ReactNode;
  columns?: number;
  disabled?: boolean;
  density?: UiDensity;
  className?: string;
}): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const resolvedDensity = useDensity(density);
  const current = options.find((o) => o.value === value);

  const handleChange = React.useCallback(
    (nextValue: T | null) => {
      onValueChange(nextValue);
      setOpen(false);
    },
    [onValueChange],
  );

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        data-slot="icon-combo-trigger"
        data-density={density}
        className={cn(
          "inline-flex size-(--control-h) items-center justify-center rounded-sm border border-input bg-popover shadow-2xs transition-colors hover:border-foreground/35 hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-background/70",
          className,
        )}
        disabled={disabled}
        // mousedown 기본 동작(포커스 이동) 차단 — 편집 textarea의 포커스를 유지한다.
        onMouseDown={(e) => e.preventDefault()}
      >
        {value === null
          ? (renderNullTrigger?.() ?? null)
          : current
            ? renderTrigger(current)
            : null}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner className="z-100001" sideOffset={4} align="start">
          <PopoverPrimitive.Popup
            data-slot="icon-combo-popup"
            data-density={resolvedDensity}
            className="rounded-lg border border-border bg-popover p-1.5 shadow-xl data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2"
          >
            <div
              className="grid gap-1"
              style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}
            >
              {nullable && (
                <button
                  type="button"
                  className={cn(
                    "flex items-center justify-center rounded-sm px-1.5 py-1 text-xs hover:bg-accent hover:text-accent-foreground transition-colors",
                    value === null && "bg-ribbon-active text-foreground",
                  )}
                  onClick={() => handleChange(null)}
                >
                  <span className="text-muted-foreground">{nullLabel}</span>
                </button>
              )}
              {options.map((option) => {
                const isSelected = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    className={cn(
                      "flex items-center justify-center rounded-sm px-1.5 py-1 text-xs hover:bg-accent hover:text-accent-foreground transition-colors",
                      isSelected && "bg-ribbon-active text-foreground",
                    )}
                    onClick={() => handleChange(option.value)}
                  >
                    {renderOption(option, isSelected)}
                  </button>
                );
              })}
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export { IconCombo };