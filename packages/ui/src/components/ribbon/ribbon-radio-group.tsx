import * as React from 'react';
import { RadioGroup } from '@base-ui/react/radio-group';
import { Radio } from '@base-ui/react/radio';
import { cn } from '../../lib/utils';

type RibbonRadioGroupProps = {
  /** 현재 선택 값. null이면 미선택. */
  value: string | null;
  /** 값 변경 콜백(미선택 null 가능). */
  onValueChange: (value: string | null) => void;
  children: React.ReactNode;
  className?: string;
  /** 접근성 라벨. */
  'aria-label'?: string;
};

/**
 * 리본 세그먼트 단일선택 그룹(라디오) — 프레임 정적/절대, AI 수동/자동 등.
 * 탭 스트립과 달리 타이트한 22px 버튼형 라디오다. 항목은 {@link RibbonRadioItem}을 사용한다.
 *
 * @param props - {@link RibbonRadioGroupProps}
 * @returns 라디오 그룹 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonRadioGroup value={position} onValueChange={setPosition} aria-label="프레임 위치">
 *   <RibbonRadioItem value="static">정적</RibbonRadioItem>
 *   <RibbonRadioItem value="absolute">절대</RibbonRadioItem>
 * </RibbonRadioGroup>
 * ```
 */
export function RibbonRadioGroup({
  value,
  onValueChange,
  children,
  className,
  ...props
}: RibbonRadioGroupProps): React.ReactElement {
  return (
    <RadioGroup
      value={value ?? ''}
      onValueChange={(v) => onValueChange(v === '' ? null : (v as string))}
      className={cn('inline-flex h-[22px] items-center gap-0', className)}
      {...props}
    >
      {children}
    </RadioGroup>
  );
}

type RibbonRadioItemProps = {
  value: string;
  disabled?: boolean;
  children: React.ReactNode;
  className?: string;
};

/**
 * 리본 라디오 항목(세그먼트 버튼).
 * 선택 시 어두운 채움(테두리 없음)으로 강조된다. 인접 항목과 간격 없이 붙어 세그먼트를 이룬다.
 *
 * 마우스 클릭 시 포커스를 가져가지 않는다(mousedown `preventDefault`) —
 * 편집 영역의 포커스를 빼앗지 않기 위한 리본 규격 동작이다.
 * 키보드(Tab) 접근은 그대로 유지된다.
 *
 * @param props - {@link RibbonRadioItemProps}
 * @returns 라디오 항목 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonRadioItem({ value, disabled, children, className }: RibbonRadioItemProps): React.ReactElement {
  return (
    <Radio.Root
      value={value}
      disabled={disabled}
      onMouseDown={(e): void => e.preventDefault()}
      className={cn(
        'inline-flex h-[22px] cursor-pointer items-center justify-center first:rounded-l-[4px] last:rounded-r-[4px] px-2 text-xs not-first:-ml-px',
        'border border-input bg-popover transition-colors outline-none select-none dark:bg-background/60',
        'hover:bg-ribbon-hover disabled:hover:bg-transparent focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring/40',
        'data-checked:z-10 data-checked:border-ribbon-active-border data-checked:bg-ribbon-active data-checked:font-medium data-checked:text-foreground',
        'disabled:cursor-not-allowed disabled:opacity-45',
        className,
      )}
    >
      {children}
    </Radio.Root>
  );
}
