import * as React from 'react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
} from '@publix/ui';
import { ChevronDown } from 'lucide-react';

type PropertySectionProps = {
  /** 섹션 제목 (예: "변환", "모양", "정렬"). */
  title: string;
  /** 섹션 기본 펼침 여부. 기본 true(펼침). */
  defaultOpen?: boolean;
  /** 섹션 본문 내용. */
  children: React.ReactNode;
  /** 제목 우측에 표시할 보조 요소(예: 요약 값). */
  trailing?: React.ReactNode;
};

/**
 * 속성 패널의 접이식(collapsible) 섹션 컨테이너.
 *
 * InDesign Properties 패널처럼 제목 행을 클릭해 본문을 접고/펼 수 있다.
 * 제목 행은 좌측 접기 화살표 + 제목 + (선택) 우측 보조 요소로 구성된다.
 *
 * @param props - {@link PropertySectionProps}
 * @returns 접이식 섹션 JSX
 * @throws 없음 — 이 컴포넌트는 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <PropertySection title="변환">
 *   <TransformControls ... />
 * </PropertySection>
 * ```
 */
export function PropertySection({
  title,
  defaultOpen = true,
  children,
  trailing,
}: PropertySectionProps): React.ReactElement {
  const [open, setOpen] = React.useState<boolean>(defaultOpen);

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        className={cn(
          'flex w-full items-center gap-1.5 border-t border-border px-2 py-1.5',
          'text-xs font-medium text-foreground/80 transition-colors hover:bg-muted/50',
        )}
      >
        <ChevronDown
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform',
            !open && '-rotate-90',
          )}
        />
        <span className="flex-1 text-left">{title}</span>
        {trailing}
      </CollapsibleTrigger>
      <CollapsibleContent className="px-2 py-2">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
