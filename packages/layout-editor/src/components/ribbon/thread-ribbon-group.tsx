import * as React from 'react';
import { RibbonButton, RibbonGroup, RibbonLargeButton, RibbonRow, RibbonStack } from '@publix/ui';
import { Eye, EyeOff, Link2, Scissors, Unlink2 } from 'lucide-react';

type ThreadRibbonGroupProps = {
  showConnectors: boolean;
  onToggleConnectors: () => void;
  canUnlink: boolean;
  canSplit: boolean;
  canLinkSelected: boolean;
  onUnlink: () => void;
  onSplit: () => void;
  onLinkSelected: () => void;
};

/**
 * 텍스트 탭의 스레드 리본 그룹.
 *
 * 포트 드래그의 보조 진입점이다 — 연결선 표시 토글, 다중 선택 순서 연결,
 * 단일 선택 연결 해제/이후 분할. 활성화 조건은 선택 프레임의 스레드 상태
 * (`EditManager.getThreadState`)에서 계산되어 props로 전달된다.
 *
 * @param props - 컴포넌트 props
 * @param props.showConnectors - 연결선 표시 여부
 * @param props.onToggleConnectors - 연결선 토글 핸들러
 * @param props.canUnlink - 연결 해제 가능 여부
 * @param props.canSplit - 이후 분할 가능 여부
 * @param props.canLinkSelected - 선택 순서 연결 가능 여부
 * @param props.onUnlink - 연결 해제 핸들러
 * @param props.onSplit - 이후 분할 핸들러
 * @param props.onLinkSelected - 선택 순서대로 연결 핸들러
 * @returns 리본 그룹
 *
 * @example
 * ```tsx
 * <ThreadRibbonGroup showConnectors={showThreadConnectors} onToggleConnectors={toggle} ... />
 * ```
 */
export function ThreadRibbonGroup(props: ThreadRibbonGroupProps): React.ReactElement {
  return (
    <RibbonGroup label="스레드">
      <RibbonLargeButton
        icon={props.showConnectors ? <Eye className="size-6" /> : <EyeOff className="size-6" />}
        label="연결선"
        active={props.showConnectors}
        onClick={props.onToggleConnectors}
      />
      <RibbonStack>
        <RibbonRow>
          <RibbonButton
            aria-label="선택 연결"
            onClick={props.onLinkSelected}
            disabled={!props.canLinkSelected}
            className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
          >
            <Link2 className="size-3.5 shrink-0" />
            <span>선택 연결</span>
          </RibbonButton>
        </RibbonRow>
        <RibbonRow>
          <RibbonButton
            aria-label="연결 해제"
            onClick={props.onUnlink}
            disabled={!props.canUnlink}
            className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
          >
            <Unlink2 className="size-3.5 shrink-0" />
            <span>연결 해제</span>
          </RibbonButton>
        </RibbonRow>
        <RibbonRow>
          <RibbonButton
            aria-label="이후 분할"
            onClick={props.onSplit}
            disabled={!props.canSplit}
            className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
          >
            <Scissors className="size-3.5 shrink-0" />
            <span>이후 분할</span>
          </RibbonButton>
        </RibbonRow>
      </RibbonStack>
    </RibbonGroup>
  );
}
