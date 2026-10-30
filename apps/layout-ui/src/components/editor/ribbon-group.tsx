import * as React from 'react';
import { Button, cn } from '@publix/ui';

type RibbonGroupProps = {
  /** 그룹 하단에 표시할 이름 (예: "테두리", "서체"). */
  label: string;
  children: React.ReactNode;
  className?: string;
};

/**
 * 리본 그룹 — Office 리본의 3행 그리드 컨테이너.
 *
 * 컨트롤 밴드(92px = 3행×28px + 2×간격4px)와 하단 그룹명(15px)으로 구성된다.
 * children은 서브 클러스터(RibbonStack/RibbonRow/RibbonGrid)를 가로로 나열하며,
 * 행은 위쪽부터 채워진다(Office 규칙: 행1→행2→행3, 미사용 행은 비운다).
 * 그룹 간 구분은 우측 border-r가 담당한다.
 *
 * @param props - {@link RibbonGroupProps}
 * @returns 리본 그룹 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonGroup({ label, children, className }: RibbonGroupProps): React.ReactElement {
  return (
    <div className={cn('flex shrink-0 flex-col border-r border-border/60 px-[5px] last:border-r-0', className)}>
      <div className="flex h-[92px] items-start gap-1.5">{children}</div>
      <div className="h-[15px] truncate text-center text-[11px] leading-[15px] text-muted-foreground">{label}</div>
    </div>
  );
}

type RibbonStackProps = {
  children: React.ReactNode;
  className?: string;
};

/**
 * 세로 행 스택(최대 3행) — Office 리본의 기본 세로 흐름.
 * 각 자식은 RibbonRow(28px)이며 행 간격은 4px.
 *
 * @param props - {@link RibbonStackProps}
 * @returns 세로 스택 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonStack({ children, className }: RibbonStackProps): React.ReactElement {
  return <div className={cn('flex flex-col gap-1', className)}>{children}</div>;
}

type RibbonRowProps = {
  children: React.ReactNode;
  className?: string;
};

/**
 * 가로 1행(28px) — Office의 buttonGroup 가로 나열에 해당한다.
 * 토글 버튼 묶음(정렬 4개 등)과 라벨+입력 쌍을 한 행에 놓는다.
 *
 * @param props - {@link RibbonRowProps}
 * @returns 행 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonRow({ children, className }: RibbonRowProps): React.ReactElement {
  return <div className={cn('flex h-7 items-center gap-0.5', className)}>{children}</div>;
}

type RibbonGridProps = {
  /** 컬럼 수 (예: 2×2 그리드면 2, 2×3 그리드면 3). */
  cols: number;
  children: React.ReactNode;
  className?: string;
};

/**
 * 토글 버튼 그리드(행 우선 채움) — 2×2, 2×3 등 배치용.
 * 셀은 size-7 버튼을 권장하며 셀 간격은 4px.
 *
 * @param props - {@link RibbonGridProps}
 * @returns 그리드 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonGrid({ cols, children, className }: RibbonGridProps): React.ReactElement {
  return (
    <div
      className={cn('grid gap-1', className)}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {children}
    </div>
  );
}

type RibbonLargeButtonProps = {
  /** size-8 아이콘 요소. */
  icon: React.ReactNode;
  /** 아이콘 아래 라벨 (최대 2줄). */
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  /** 파괴적 동작(삭제 등) 여부 — destructive 색상 적용. */
  destructive?: boolean;
  className?: string;
};

/**
 * 리본 대형 버튼 — 3행 전체를 차지하는 주요 기능 버튼(Office Paste 패턴).
 * 32px 아이콘 + 하단 라벨 2줄(13px 행높이)로 구성된다.
 *
 * @param props - {@link RibbonLargeButtonProps}
 * @returns 대형 버튼 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 */
export function RibbonLargeButton({
  icon,
  label,
  onClick,
  disabled,
  destructive,
  className,
}: RibbonLargeButtonProps): React.ReactElement {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex h-[88px] w-[52px] shrink-0 flex-col items-center justify-center gap-1 rounded-none px-1',
        destructive && 'text-destructive hover:text-destructive',
        className,
      )}
    >
      {icon}
      <span className="line-clamp-2 text-center text-[11px] leading-[13px]">{label}</span>
    </Button>
  );
}