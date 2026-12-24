import * as React from 'react';
import { Button, cn, Kbd, KbdGroup, Tooltip, TooltipContent, TooltipTrigger } from '@publix/ui';
import { PanelRightOpen } from 'lucide-react';
import type { PanelRegistration } from '../panel/panel-registry';

/** {@link SidebarRail}의 props. */
export type SidebarRailProps = {
  /** 레일에 표시할 패널 (사이드바 탭과 같은 목록·순서). */
  panels: readonly PanelRegistration[];
  /** 마지막으로 활성이던 패널 키. */
  activeKey: string;
  /** 펼치기 버튼 ref — 접은 직후 포커스를 옮기는 데 쓴다. */
  expandButtonRef: React.Ref<HTMLButtonElement>;
  /** 마지막 패널 그대로 사이드바를 펼친다. */
  onExpand: () => void;
  /** 지정한 패널로 사이드바를 펼친다. */
  onSelect: (key: string) => void;
};

/**
 * 접힌 사이드바를 대신하는 아이콘 레일.
 *
 * @param props - {@link SidebarRailProps}
 * @returns 레일 요소
 * @throws 없음
 * @example
 * ```tsx
 * <SidebarRail panels={panels} activeKey="page" expandButtonRef={ref} onExpand={open} onSelect={openPanel} />
 * ```
 */
export const SidebarRail = ({
  panels,
  activeKey,
  expandButtonRef,
  onExpand,
  onSelect,
}: SidebarRailProps): React.ReactElement => (
  <nav aria-label="사이드바 패널" className="flex w-11 shrink-0 flex-col items-center bg-card">
    <div className="flex h-8 w-full shrink-0 items-center justify-center border-b">
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              ref={expandButtonRef}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onExpand}
              className="size-6"
              aria-label="사이드바 펼치기"
            >
              <PanelRightOpen className="size-3.5" />
            </Button>
          )}
        />
        <TooltipContent side="left">
          사이드바 펼치기
          <KbdGroup><Kbd>Ctrl</Kbd><Kbd>\</Kbd></KbdGroup>
        </TooltipContent>
      </Tooltip>
    </div>
    <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-2">
      {panels.map(({ key, label, icon: Icon }) => (
        <Tooltip key={key}>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onSelect(key)}
                className={cn('size-8 shrink-0', key === activeKey && 'bg-primary/15 text-primary')}
                aria-label={`${label} 패널 열기`}
                aria-current={key === activeKey ? 'true' : undefined}
              >
                {Icon ? <Icon className="size-4" /> : <span aria-hidden="true">{label.slice(0, 1)}</span>}
              </Button>
            )}
          />
          <TooltipContent side="left">{label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  </nav>
);
