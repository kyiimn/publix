import * as React from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';

type RibbonComboBoxOption<T extends string> = { value: T; label: string; disabled?: boolean };

type RibbonComboBoxProps<T extends string> = {
  /** 현재 선택 값 (nullable 시 null 가능). */
  value: T | null;
  onValueChange: (value: T | null) => void;
  options: ReadonlyArray<RibbonComboBoxOption<T>>;
  /** "없음" 선택 가능 여부. true면 목록 맨 앞에 null 항목 추가. */
  nullable?: boolean;
  /** "없음" 항목 라벨. */
  nullLabel?: string;
  /** 값이 없을 때 트리거에 표시할 placeholder (텍스트 모드). */
  placeholder?: string;
  disabled?: boolean;
  /** 아이콘/견본 그리드 모드의 열 수. */
  columns?: number;
  /** 트리거 커스텀 콘텐츠(아이콘/색상 견본 모드). 미지정 시 라벨+셰브론 텍스트 모드. */
  renderTrigger?: (option: RibbonComboBoxOption<T>) => React.ReactNode;
  /** 값이 null일 때 트리거 커스텀 콘텐츠. */
  renderNullTrigger?: () => React.ReactNode;
  /** 팝업 옵션 셀 커스텀 콘텐츠. */
  renderOption?: (option: RibbonComboBoxOption<T>, isSelected: boolean) => React.ReactNode;
  /** 트리거 폭 클래스 (예: "w-32"). */
  widthClass?: string;
  /** 드롭다운 열림/닫힘 콜백 (편집 포커스 복원용). */
  onOpenChange?: (open: boolean) => void;
  /** 트리거 mousedown 포커스 차단 핸들러. */
  onMouseDown?: (e: React.MouseEvent) => void;
  className?: string;
  /** 트리거 접근성 라벨 (스크린리더). */
  'aria-label'?: string;
};

/**
 * 리본 콤보박스(22px) — 현재값을 라벨로 표시하는 타이트 드롭다운.
 *
 * `Select`(텍스트 선택)와 `IconCombo`(아이콘/색상 선택)를 통합한 리본 규격 컴포넌트다.
 * `renderTrigger`를 주면 아이콘/견본 모드, 없으면 라벨+셰브론 텍스트 모드로 동작한다.
 * 옵션 선택 시 팝업이 자동으로 닫힌다.
 *
 * @template T - 옵션 값 타입 (string 리터럴 등)
 * @param props - {@link RibbonComboBoxProps}
 * @returns 콤보박스 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * // 텍스트 모드 (글꼴 선택)
 * <RibbonComboBox value={font} onValueChange={setFont} options={fonts} placeholder="글꼴" widthClass="w-32" />
 *
 * // 아이콘 모드 (테두리 스타일)
 * <RibbonComboBox
 *   value={style} onValueChange={setStyle} options={styles} columns={1}
 *   renderTrigger={(o) => <StyleIcon width={16} height={16} />}
 *   renderOption={(o) => <span className="flex items-center gap-1.5"><StyleIcon width={16} height={16} /><span className="text-xs">{o.label}</span></span>}
 * />
 * ```
 */
export function RibbonComboBox<T extends string>({
  value,
  onValueChange,
  options,
  nullable = false,
  nullLabel = '없음',
  placeholder,
  disabled = false,
  columns = 1,
  renderTrigger,
  renderNullTrigger,
  renderOption,
  widthClass,
  onOpenChange,
  onMouseDown,
  className,
  'aria-label': ariaLabel,
}: RibbonComboBoxProps<T>): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const current = options.find((o) => o.value === value);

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

  const isIconMode = renderTrigger !== undefined;

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger
        data-slot="ribbon-combobox-trigger"
        disabled={disabled}
        onMouseDown={onMouseDown}
        aria-label={ariaLabel}
        className={cn(
          isIconMode
            ? 'inline-flex size-[22px] items-center justify-center rounded-[4px] border border-input bg-popover shadow-2xs dark:bg-background/70'
            : 'inline-flex h-[22px] items-center justify-between gap-1 rounded-[4px] border border-input bg-popover px-1.5 text-xs shadow-2xs dark:bg-background/70',
          'transition-colors hover:border-foreground/35 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35',
          'disabled:cursor-not-allowed disabled:opacity-45',
          widthClass,
          className,
        )}
      >
        {value === null
          ? (renderNullTrigger?.() ?? (isIconMode ? null : <span className="text-muted-foreground">{placeholder ?? nullLabel}</span>))
          : isIconMode
            ? (current ? renderTrigger(current) : null)
            : (
                <>
                  <span className="truncate">{current?.label ?? placeholder ?? ''}</span>
                  <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                </>
              )}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner className="z-100000" sideOffset={4} align="start">
          <PopoverPrimitive.Popup
            data-slot="ribbon-combobox-popup"
            className="rounded-lg border border-border bg-popover p-1 shadow-xl data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2"
          >
            <div className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {nullable && (
                <button
                  type="button"
                  className={cn(
                    'flex items-center justify-center rounded-[4px] px-2 py-1 text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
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
                    disabled={option.disabled === true}
                    className={cn(
                      'flex items-center justify-center rounded-[4px] px-2 py-1 text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
                      'disabled:cursor-not-allowed disabled:opacity-45',
                      isSelected && 'bg-ribbon-active text-foreground',
                    )}
                    onClick={() => handleChange(option.value)}
                  >
                    {renderOption ? renderOption(option, isSelected) : option.label}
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

type RibbonColorOption = { value: string; label: string; hex: string };

type RibbonColorComboProps = {
  /** 현재 선택 색상 이름 (null이면 미선택). */
  value: string | null;
  onValueChange: (value: string | null) => void;
  options: ReadonlyArray<RibbonColorOption>;
  nullable?: boolean;
  nullLabel?: string;
  disabled?: boolean;
  onMouseDown?: (e: React.MouseEvent) => void;
  className?: string;
};

/**
 * 리본 색상 견본 콤보 — 테두리/배경/글자색 선택용.
 * 트리거에 현재 색상 견본(size-5)을 표시하고, 클릭하면 색상 목록 팝업이 열린다.
 * `{@link RibbonComboBox}`의 색상 특화 래퍼다.
 *
 * @param props - {@link RibbonColorComboProps}
 * @returns 색상 견본 콤보 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonColorCombo
 *   value={color} onValueChange={setColor} nullable nullLabel="없음"
 *   options={colors.map((c) => ({ value: c.name, label: c.name, hex: cmykToHex(...) }))}
 * />
 * ```
 */
export function RibbonColorCombo({
  value,
  onValueChange,
  options,
  nullable = false,
  nullLabel = '없음',
  disabled = false,
  onMouseDown,
  className,
}: RibbonColorComboProps): React.ReactElement {
  const current = options.find((o) => o.value === value);

  return (
    <RibbonComboBox<string>
      value={value}
      onValueChange={onValueChange}
      options={options}
      nullable={nullable}
      nullLabel={nullLabel}
      disabled={disabled}
      onMouseDown={onMouseDown}
      className={className}
      columns={1}
      renderTrigger={(o) => {
        const co = options.find((c) => c.value === o.value);
        return (
          <span className="inline-block size-4 border border-border" style={{ backgroundColor: co ? co.hex : 'transparent' }} />
        );
      }}
      renderNullTrigger={() => <span className="inline-block size-4 border border-dashed border-border" />}
      renderOption={(o) => {
        const co = options.find((c) => c.value === o.value);
        return (
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-4 border border-border" style={{ backgroundColor: co ? co.hex : 'transparent' }} />
            <span className="text-xs">{o.label}</span>
          </span>
        );
      }}
    />
  );
}

export type { RibbonComboBoxOption, RibbonColorOption };
