import * as React from 'react';
import { Copy, AlertTriangle } from 'lucide-react';
import type { WeekPlanCopyResponse } from '@paper-gen/dto';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const DAY_OPTIONS = [
  { value: '0', label: '일요일' },
  { value: '1', label: '월요일' },
  { value: '2', label: '화요일' },
  { value: '3', label: '수요일' },
  { value: '4', label: '목요일' },
  { value: '5', label: '금요일' },
  { value: '6', label: '토요일' },
] as const;

const dayLabel = (value: string): string =>
  DAY_OPTIONS.find((d) => d.value === value)?.label ?? '';

/**
 * Props for {@link WeekPlanCopyDialog}.
 */
export interface WeekPlanCopyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCopied: (targetDay: number) => void;
  /** Current day shown in the list (the default source day). */
  currentDay: number;
  onCopy: (sourceDay: number, targetDay: number) => Promise<WeekPlanCopyResponse>;
}

/**
 * Dialog for copying all week-plan entries from one day to another. Renders a
 * two-step flow: the main Dialog picks source/target day, and a following
 * AlertDialog strongly warns that the target day's existing plans are deleted
 * and overwritten before the copy runs.
 *
 * @param props - See {@link WeekPlanCopyDialogProps}.
 * @returns The dialog component.
 */
export function WeekPlanCopyDialog({
  open,
  onOpenChange,
  onCopied,
  currentDay,
  onCopy,
}: WeekPlanCopyDialogProps): React.ReactElement {
  const [sourceDay, setSourceDay] = React.useState(String(currentDay));
  const [targetDay, setTargetDay] = React.useState(String(currentDay));
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setSourceDay(String(currentDay));
    setTargetDay(String(currentDay));
    setError(null);
    setSubmitting(false);
    setConfirmOpen(false);
  }, [open, currentDay]);

  const isSameDay = sourceDay === targetDay;

  const handleConfirmCopy = React.useCallback(async (): Promise<void> => {
    setSubmitting(true);
    setError(null);
    try {
      await onCopy(Number(sourceDay), Number(targetDay));
      setConfirmOpen(false);
      onOpenChange(false);
      onCopied(Number(targetDay));
    } catch (err) {
      setConfirmOpen(false);
      const message = err instanceof Error ? err.message : (String(err) || '복사에 실패했습니다.');
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [sourceDay, targetDay, onCopy, onOpenChange, onCopied]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Copy className="h-5 w-5" />
              주간계획 복사
            </DialogTitle>
            <DialogDescription>선택한 요일의 주간계획을 다른 요일로 복사합니다.</DialogDescription>
          </DialogHeader>
          {error && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          <div className="flex flex-col gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="sourceDay">복사할 요일 (원본) <span className="text-destructive">*</span></Label>
              <Select value={sourceDay} onValueChange={(val) => setSourceDay(val ?? sourceDay)}>
                <SelectTrigger id="sourceDay" className="w-full">
                  <SelectValue placeholder="요일을 선택하세요">
                    {dayLabel(sourceDay)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {DAY_OPTIONS.map((d) => (
                    <SelectItem key={d.value} value={d.value}>
                      {d.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="targetDay">대상 요일 <span className="text-destructive">*</span></Label>
              <Select value={targetDay} onValueChange={(val) => setTargetDay(val ?? targetDay)}>
                <SelectTrigger id="targetDay" className="w-full">
                  <SelectValue placeholder="요일을 선택하세요">
                    {dayLabel(targetDay)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {DAY_OPTIONS.map((d) => (
                    <SelectItem key={d.value} value={d.value}>
                      {d.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {isSameDay && (
                <p className="text-sm text-destructive">원본과 대상 요일이 같습니다. 다른 요일을 선택하세요.</p>
              )}
            </div>
            <div className="rounded-md border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  대상 요일의 기존 주간계획은 <strong className="font-semibold">모두 삭제</strong>되고
                  원본 요일의 내용으로 <strong className="font-semibold">덮어쓰기</strong>됩니다. 이 작업은 되돌릴 수 없습니다.
                </span>
              </div>
            </div>
          </div>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button
              disabled={isSameDay || submitting}
              onClick={() => setConfirmOpen(true)}
            >
              <Copy className="h-4 w-4" />
              복사
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!submitting) setConfirmOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" />
              주간계획 덮어쓰기
            </AlertDialogTitle>
            <AlertDialogDescription>
              <span className="block">
                <strong className="font-semibold text-destructive">{dayLabel(targetDay)}</strong>의 기존 주간계획이
                <strong className="font-semibold text-destructive"> 모두 삭제</strong>되고,
                <strong className="font-semibold"> {dayLabel(sourceDay)}</strong>의 주간계획으로 덮어쓰기됩니다.
              </span>
              <span className="mt-2 block font-semibold text-destructive">
                이 작업은 되돌릴 수 없습니다. 계속하시겠습니까?
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>취소</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={(e: React.MouseEvent) => {
                e.preventDefault();
                void handleConfirmCopy();
              }}
              disabled={submitting}
            >
              {submitting ? '복사 중...' : '덮어쓰기'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}