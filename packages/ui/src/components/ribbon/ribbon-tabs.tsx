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
 * 배경·하단 경계가 없다 — 리본 본문과 연속된 표면(Outlook 규격)이며,
 * 활성 탭 구분은 {@link RibbonTab}의 밑줄이 담당한다.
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
    <div role="tablist" className={cn('flex items-end gap-0.5 px-3 pt-1', className)} {...props}>
      {children}
    </div>
  );
}

type RibbonTabProps = {
  /** 선택된 탭 여부. true면 볼드 텍스트 + 하단 밑줄(Outlook 규격) 적용. */
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
};

/**
 * 리본 탭 단일 버튼.
 * 활성 탭은 상자 테두리 대신 볼드 텍스트와 하단 2px 밑줄(전경색)로 강조하며,
 * 비활성 탭은 배경 없이 muted 텍스트, hover 시 배경 채움으로 전환한다(Outlook 규격).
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
        'relative inline-flex h-8 cursor-pointer items-center rounded-t-md px-3 text-[13px] transition-colors',
        'after:absolute after:inset-x-2.5 after:bottom-0 after:h-[2.5px] after:rounded-full after:transition-all after:content-[""]',
        selected
          ? 'font-semibold text-foreground after:bg-primary'
          : 'font-normal text-muted-foreground hover:bg-ribbon-hover hover:text-foreground hover:after:bg-muted-foreground/40',
        className,
      )}
    >
      {children}
    </button>
  );
}
