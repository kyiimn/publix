import * as React from 'react';
import { cn } from '../../lib/utils';

type RibbonTabListProps = {
  children: React.ReactNode;
  className?: string;
  /** 접근성 라벨 (탭 스트립 그룹). */
  'aria-label'?: string;
};

/**
 * 리본 탭 스트립(탭 버튼들의 가로 컨테이너).
 * 리본 상단의 탭 바 역할을 하며, 각 탭은 {@link RibbonTab}으로 렌더한다.
 *
 * @param props - {@link RibbonTabListProps}
 * @returns 탭 스트립 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <RibbonTabList aria-label="리본 탭">
 *   <RibbonTab selected={active === 'home'} onClick={() => setActive('home')}>홈</RibbonTab>
 * </RibbonTabList>
 * ```
 */
export function RibbonTabList({
  children,
  className,
  ...props
}: RibbonTabListProps): React.ReactElement {
  return (
    <div role="tablist" className={cn('flex items-end gap-1 border-b border-border px-2 pt-1', className)} {...props}>
      {children}
    </div>
  );
}

type RibbonTabProps = {
  /** 선택된 탭 여부. true면 활성 스타일(배경 + 테두리) 적용. */
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
};

/**
 * 리본 탭 단일 버튼.
 * Office 리본의 탭 헤더(24px)에 해당하며, 선택 시 상단 테두리+배경으로 강조한다.
 *
 * 마우스 클릭 시 포커스를 가져가지 않는다(mousedown `preventDefault`) —
 * 편집 영역의 포커스를 빼앗지 않기 위한 리본 규격 동작이다.
 * 키보드(Tab) 접근은 그대로 유지된다.
 *
 * @param props - {@link RibbonTabProps}
 * @returns 탭 버튼 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonTab({ selected, onClick, children, className }: RibbonTabProps): React.ReactElement {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onClick}
      onMouseDown={(e: React.MouseEvent<HTMLButtonElement>): void => e.preventDefault()}
      className={cn(
        'cursor-pointer rounded-t px-3 py-1 text-xs',
        selected
          ? 'border border-b-0 border-border bg-background font-medium text-foreground'
          : 'text-muted-foreground hover:bg-muted/50',
        className,
      )}
    >
      {children}
    </button>
  );
}
