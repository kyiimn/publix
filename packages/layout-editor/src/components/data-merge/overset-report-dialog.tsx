import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@publix/ui';
import type { OversetTextReport } from 'layout-element/react';

export type OversetReportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report: OversetTextReport | null;
};

/**
 * 병합 결과의 오버셋(넘침) 텍스트 리포트 다이얼로그.
 *
 * `detectOversetText`(엔진) 결과를 표시한다. 호스트가 폰트·색상 리소스를 주입해
 * 실제 조판 후 `TextFrameEngine.overflow`를 집계한 `OversetTextReport`를 전달한다.
 *
 * @param props - 다이얼로그 열림 상태와 리포트
 * @param props.open - 열림 여부
 * @param props.onOpenChange - 열림 상태 변경 핸들러
 * @param props.report - 엔진 오버셋 리포트. `null`이면 빈 상태로 표시한다
 * @returns 오버셋 리포트 다이얼로그
 * @throws 없음
 */
export const OversetReportDialog: React.FC<OversetReportDialogProps> = ({ open, onOpenChange, report }) => {
  const frames = report?.frames ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>오버셋 텍스트 리포트</DialogTitle>
        </DialogHeader>

        {frames.length === 0 ? (
          <p className="text-xs text-muted-foreground">오버셋 텍스트가 없습니다.</p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-auto text-xs">
            {frames.map((frame) => (
              <li key={frame.frameId} className="flex items-center justify-between gap-4">
                <span className="truncate font-mono text-xs">{frame.frameId}</span>
                <span className="shrink-0 text-muted-foreground">{frame.overflowLines}줄 넘침</span>
              </li>
            ))}
          </ul>
        )}

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>닫기</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
