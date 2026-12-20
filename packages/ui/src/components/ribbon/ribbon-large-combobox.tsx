import * as React from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';

type RibbonLargeComboBoxOption<T extends string> = {
  /** 선택 값. */
  value: T;
  /** 표시 라벨 (트리거 하단 + 목록). */
  label: string;
  /** 항목 아이콘 — 트리거에서는 size-6(24px), 목록에서는 size-4(16px)로 자동 조정된다. */
  icon: React.ReactNode;
};

type RibbonLargeComboBoxProps<T extends string> = {
  /** 현재 선택 값 (nullable 시 null 가능). */
  value: T | null;
  onValueChange: (value: T | null) => void;
  options: ReadonlyArray<RibbonLargeComboBoxOption<T>>;
  /** 값이 없을 때 트리거 하단에 표시할 placeholder 라벨. */
  placeholder?: string;
  /**
   * 트리거 라벨 접두어 — 선택 시 `"접두어-선택라벨"`로, 미선택 시 접두어만 표시한다.
   * 선택값만으로는 무엇을 나타내는지 알기 어려울 때(예: "행말걸침-없음") 사용한다.
   */
  labelPrefix?: string;
  /** "없음" 선택 가능 여부. true면 목록 맨 앞에 null 항목 추가. */
  nullable?: boolean;
  /** "없음" 항목 라벨. */
  nullLabel?: string;
  disabled?: boolean;
  /** 드롭다운 열림/닫힘 콜백 (편집 포커스 복원용). */
  onOpenChange?: (open: boolean) => void;
  /** 트리거 mousedown 포커스 차단 핸들러. */
  onMouseDown?: (e: React.MouseEvent) => void;
  className?: string;
};

/**
 * 리본 대형 콤보박스(70px) — 대형 버튼 트리거 + 드롭다운 목록.
 *
 * {@link RibbonLargeButton} 규격(아이콘 + 하단 라벨 + 라벨 오른쪽 인라인 chevron, 강제 2줄 없음)을
 * 트리거로 사용하며, 선택된 항목의 아이콘·라벨을 트리거에 표시한다. 값이 없으면 `placeholder`만 표시한다.
 * {@link RibbonComboBox}(22px)의 대형 버전으로, 같은 Popover 기반 드롭다운을 쓴다.
 *
 * @template T - 옵션 값 타입 (string 리터럴 등)
 * @param props - {@link RibbonLargeComboBoxProps}
 * @returns 대형 콤보박스 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonLargeComboBox
 *   value={borderStyle}
 *   onValueChange={setBorderStyle}
 *   placeholder="선 스타일"
 *   options={[
 *     { value: 'solid', label: '실선', icon: <SolidIcon /> },
 *     { value: 'dotted', label: '점선', icon: <DottedIcon /> },
 *   ]}
 * />
 * ```
 */
export function RibbonLargeComboBox<T extends string>({
  value,
  onValueChange,
  options,
  placeholder,
  labelPrefix,
  nullable = false,
  nullLabel = '없음',
  disabled = false,
  onOpenChange,
  onMouseDown,
  className,
}: RibbonLargeComboBoxProps<T>): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const current = options.find((o) => o.value === value);

  const triggerLabel = current
    ? labelPrefix ? `${labelPrefix}-${current.label}` : current.label
    : labelPrefix ?? placeholder ?? '';

  const handleOpenChange = React.useCallback(
    (next: boolean): void => {
      setOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );

  const handleChange = React.useCallback(
    (nextValue: T | null): void => {
      onValueChange(nextValue);
      setOpen(false);
    },
    [onValueChange],
  );

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger
        data-slot="ribbon-large-combobox-trigger"
        disabled={disabled}
        onMouseDown={onMouseDown}
        className={cn(
          'flex h-[68px] min-w-[50px] max-w-[96px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-[6px] px-1.5 text-foreground',
          'transition-colors hover:bg-ribbon-hover disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          'disabled:cursor-not-allowed disabled:opacity-45',
          className,
        )}
      >
        <span className="flex h-6 items-center justify-center [&_svg]:size-6">
          {current?.icon}
        </span>
        <span className="flex items-center gap-0.5 text-[11px] leading-[13px]">
          <span className={cn('text-center', current ? 'text-foreground' : 'text-muted-foreground')}>
            {triggerLabel}
          </span>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
        </span>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner className="z-100000" sideOffset={4} align="start">
          <PopoverPrimitive.Popup
            data-slot="ribbon-large-combobox-popup"
            className="rounded-lg border border-border bg-popover p-1 shadow-xl data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2"
          >
            <div className="flex flex-col gap-0.5">
              {nullable && (
                <button
                  type="button"
                  className={cn(
                    'flex items-center gap-2 rounded-[4px] px-2 py-1 text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
                    value === null && 'bg-ribbon-active text-foreground',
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
                      'flex items-center gap-2 rounded-[4px] px-2 py-1 text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
                      isSelected && 'bg-ribbon-active text-foreground',
                    )}
                    onClick={() => handleChange(option.value)}
                  >
                    <span className="shrink-0 [&_svg]:size-4">{option.icon}</span>
                    <span>{option.label}</span>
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

export type { RibbonLargeComboBoxOption };
