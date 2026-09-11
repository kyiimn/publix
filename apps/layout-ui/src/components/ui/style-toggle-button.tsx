import * as React from "react"
import { Check } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/** 색상 선택 메뉴 항목. `value: ''`는 상속(글자색 따름)을 의미한다. */
export type StyleToggleColorOption = {
  /** 색상 식별자. `''` = 상속 */
  value: string;
  /** 메뉴에 표시할 라벨 */
  label: string;
  /** 견본 swatch 배경색 (CSS color 값) */
  swatch: string;
};

/**
 * 선 스타일(underline/breakline/outline 등) 토글 버튼 + 우클릭 색상 선택 메뉴.
 *
 * 좌클릭: 토글 동작(ON↔OFF). 우클릭: 색상 선택 dropdown 메뉴 표시.
 * DropdownMenuTrigger의 기본 좌클릭 오픈은 `onOpenChange` 필터로 차단한다 —
 * 열기는 우클릭(`onContextMenu`)만 수행한다.
 *
 * @param icon - 버튼에 표시할 아이콘
 * @param label - 툴팁/aria-label 텍스트
 * @param active - 활성 상태 (true=켬, false=끔, undefined=선택안함)
 * @param disabled - 비활성화 여부
 * @param size - 버튼 크기 (Button size variant와 동일 값). 기본 'sm'
 * @param tooltip - 툴팁 표시 여부. 기본 true. false면 툴팁 래퍼 없이 버튼만 렌더링
 * @param shortcutKeys - 툴팁에 표시할 단축키 keycap 라벨 목록. 미지정 시 라벨만 표시
 * @param colorValue - 현재 선 색상. `''`=상속(기본 아이콘 색), `undefined`=미지정, string=지정 색상
 * @param colorOptions - 선택 가능한 색상 목록 (`''` 상속 항목은 컴포넌트가 자동 추가)
 * @param onToggle - 좌클릭 토글 콜백
 * @param onColorChange - 색상 변경 콜백 (`''`=상속, string=지정 색상)
 * @param className - 버튼에 추가할 클래스 (그룹 라운딩 조정 등)
 *
 * @example
 * ```tsx
 * <StyleToggleButton
 *   icon={<Underline className="size-4" />}
 *   label="밑줄"
 *   active={isUnderline}
 *   disabled={false}
 *   size="sm"
 *   tooltip={false}
 *   colorValue={style.underlineColor}
 *   colorOptions={colorOptions.map((c) => ({ value: c.name, label: c.name, swatch: c.hex }))}
 *   onToggle={() => toggle('underline')}
 *   onColorChange={(v) => applyColor('underlineColor', v)}
 * />
 * ```
 */
export const StyleToggleButton = ({
  icon,
  label,
  active,
  disabled,
  size = 'sm',
  tooltip,
  shortcutKeys,
  colorValue,
  colorOptions,
  onToggle,
  onColorChange,
  className,
}: {
  icon: React.ReactElement;
  label: string;
  active: boolean | undefined;
  disabled: boolean;
  size?: 'default' | 'sm' | 'xs' | 'icon' | 'icon-sm' | 'icon-xs';
  tooltip?: boolean;
  shortcutKeys?: readonly string[];
  colorValue: string | undefined;
  colorOptions: readonly StyleToggleColorOption[];
  onToggle: () => void;
  onColorChange: (value: string | undefined) => void;
  className?: string;
}): React.ReactElement => {
  const variant = active === undefined ? 'secondary' : active ? 'default' : 'outline';
  /** ''/undefined=상속(기본 아이콘 색), string=지정 색상 */
  const iconColor = colorValue ? colorOptions.find((o) => o.value === colorValue)?.swatch : undefined;
  const hasColor = typeof colorValue === 'string' && colorValue !== '';
  const [menuOpen, setMenuOpen] = React.useState(false);

  /** 우클릭: 기본 컨텍스트 메뉴 차단 + 색상 선택 메뉴 열기 */
  const handleContextMenu = React.useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) setMenuOpen(true);
  }, [disabled]);

  /**
   * 메뉴 오픈/클로즈 필터 — 열기 요청은 무시한다.
   * DropdownMenuTrigger가 좌클릭에 반응해 메뉴를 여는 것을 차단하고,
   * 오픈은 handleContextMenu(우클릭)만 수행한다. 닫기(외부 클릭/ESC)는 허용.
   */
  const handleMenuOpenChange = React.useCallback((open: boolean) => {
    if (!open) setMenuOpen(false);
  }, []);

  const button = (tooltipProps?: Record<string, unknown>): React.ReactElement => (
    <Button
      {...tooltipProps}
      data-slot
      type="button"
      variant={variant}
      size={size}
      disabled={disabled}
      className={className}
      style={{ color: hasColor ? iconColor : undefined }}
      aria-label={active === undefined ? `${label} (선택안함)` : active ? `${label} 켬` : `${label} 끔`}
    >
      {icon}
    </Button>
  );

  return (
    <DropdownMenu open={menuOpen} onOpenChange={handleMenuOpenChange}>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger
            render={(tooltipProps) => (
              <DropdownMenuTrigger
                disabled={disabled}
                aria-label={`${label} 색상 선택`}
                onClick={onToggle}
                onContextMenu={handleContextMenu}
                onMouseDown={(e: React.MouseEvent) => e.preventDefault()}
                render={button(tooltipProps as unknown as Record<string, unknown>)}
              />
            )}
          />
          <TooltipContent>
            {shortcutKeys && shortcutKeys.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <span>{label}</span>
                <KbdGroup>
                  {shortcutKeys.map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                </KbdGroup>
              </div>
            ) : (
              label
            )}
          </TooltipContent>
        </Tooltip>
      ) : (
        <DropdownMenuTrigger
          disabled={disabled}
          aria-label={`${label} 색상 선택`}
          onClick={onToggle}
          onContextMenu={handleContextMenu}
          onMouseDown={(e: React.MouseEvent) => e.preventDefault()}
          render={button()}
        />
      )}
      <DropdownMenuContent align="start" side="bottom">
        <DropdownMenuItem
          onClick={() => onColorChange('')}
          className={cn(colorValue === '' && 'font-semibold')}
        >
          <span className="inline-block size-4 rounded-sm border border-border mr-2" />
          <span className="text-xs">상속</span>
          {colorValue === '' && <><span className="flex-1" /><Check className="size-4" /></>}
        </DropdownMenuItem>
        {colorOptions.map((opt) => (
          <DropdownMenuItem
            key={opt.value}
            onClick={() => onColorChange(opt.value)}
            className={cn(colorValue === opt.value && 'font-semibold')}
          >
            <span
              className="inline-block size-4 rounded-sm border border-border mr-2"
              style={{ backgroundColor: opt.swatch }}
            />
            <span className="text-xs">{opt.label}</span>
            {colorValue === opt.value && <><span className="flex-1" /><Check className="size-4" /></>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
