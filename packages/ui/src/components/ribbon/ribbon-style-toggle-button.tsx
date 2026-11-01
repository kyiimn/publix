import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '../../lib/utils';
import { RibbonToggleButton } from './ribbon-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';

/** 색상 선택 메뉴 항목. `value: ''`는 상속(글자색 따름)을 의미한다. */
type RibbonStyleToggleColorOption = {
  value: string;
  label: string;
  swatch: string;
};

type RibbonStyleToggleButtonProps = {
  icon: React.ReactElement;
  label: string;
  /** 활성 상태 (true=켬, false=끔, undefined=선택안함). */
  active: boolean | undefined;
  disabled: boolean;
  /** 툴팁에 표시할 단축키 keycap 라벨 목록. 미지정 시 라벨만 표시. */
  shortcutKeys?: readonly string[];
  /** 현재 선 색상. `''`=상속, `undefined`=미지정, string=지정 색상. */
  colorValue: string | undefined;
  colorOptions: readonly RibbonStyleToggleColorOption[];
  onToggle: () => void;
  /** `''`=상속, string=지정 색상. */
  onColorChange: (value: string | undefined) => void;
  className?: string;
};

/**
 * 리본 선 스타일 토글 버튼(밑줄/취소선/외곽선) + 우클릭 색상 선택 메뉴.
 *
 * 좌클릭: 토글 동작(미지정↔끔↔켬). 우클릭: 색상 dropdown 메뉴 표시.
 * `{@link RibbonToggleButton}`의 3상태 스타일을 따르며, 리본 규격(22px)에 맞춘다.
 *
 * @param props - {@link RibbonStyleToggleButtonProps}
 * @returns 스타일 토글 버튼 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonStyleToggleButton
 *   icon={<Underline className="size-4" />}
 *   label="밑줄"
 *   active={style.underline}
 *   disabled={false}
 *   colorValue={style.underlineColor}
 *   colorOptions={colors.map((c) => ({ value: c.name, label: c.name, swatch: c.hex }))}
 *   onToggle={() => cycle('underline')}
 *   onColorChange={(v) => applyColor('underlineColor', v)}
 * />
 * ```
 */
export function RibbonStyleToggleButton({
  icon,
  label,
  active,
  disabled,
  shortcutKeys,
  colorValue,
  colorOptions,
  onToggle,
  onColorChange,
  className,
}: RibbonStyleToggleButtonProps): React.ReactElement {
  const hasColor = typeof colorValue === 'string' && colorValue !== '';
  const iconColor = hasColor ? colorOptions.find((o) => o.value === colorValue)?.swatch : undefined;
  const [menuOpen, setMenuOpen] = React.useState(false);

  /** 우클릭: 기본 컨텍스트 메뉴 차단 + 색상 선택 메뉴 열기. */
  const handleContextMenu = React.useCallback(
    (e: React.MouseEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      if (!disabled) setMenuOpen(true);
    },
    [disabled],
  );

  /** 메뉴 오픈/클로즈 필터 — 열기는 우클릭만 수행. 닫기(외부/ESC)는 허용. */
  const handleMenuOpenChange = React.useCallback((open: boolean): void => {
    if (!open) setMenuOpen(false);
  }, []);

  return (
    <DropdownMenu open={menuOpen} onOpenChange={handleMenuOpenChange}>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`${label} 색상 선택`}
        onClick={onToggle}
        onContextMenu={handleContextMenu}
        onMouseDown={(e: React.MouseEvent) => e.preventDefault()}
        render={(triggerProps) => (
          <RibbonToggleButton
            {...triggerProps}
            active={active}
            onClick={onToggle}
            disabled={disabled}
            aria-label={active === undefined ? `${label} (선택안함)` : active ? `${label} 켬` : `${label} 끔`}
            className={className}
            style={{ color: iconColor }}
          >
            {icon}
          </RibbonToggleButton>
        )}
      />
      <DropdownMenuContent align="start" side="bottom">
        <DropdownMenuItem onClick={() => onColorChange('')} className={cn(colorValue === '' && 'font-semibold')}>
          <span className="mr-2 inline-block size-4 border border-border" />
          <span className="text-xs">상속</span>
          {colorValue === '' && <><span className="flex-1" /><Check className="size-4" /></>}
        </DropdownMenuItem>
        {colorOptions.map((opt) => (
          <DropdownMenuItem
            key={opt.value}
            onClick={() => onColorChange(opt.value)}
            className={cn(colorValue === opt.value && 'font-semibold')}
          >
            <span className="mr-2 inline-block size-4 border border-border" style={{ backgroundColor: opt.swatch }} />
            <span className="text-xs">{opt.label}</span>
            {colorValue === opt.value && <><span className="flex-1" /><Check className="size-4" /></>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type { RibbonStyleToggleColorOption };
