import * as React from 'react';
import type { PrinterInfoResponse } from '@paper-gen/dto';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { fetchApi, getErrorMessage, buildQueryString } from '@/lib/api';

interface ProofPrinterSelectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 교정프린터를 조회할 매체 uid. 없으면 목록을 조회하지 않는다. */
  mediaUid: string | null;
  /** 교정출력 실행 시 선택된 프린터 정보를 전달한다. */
  onConfirm: (printer: PrinterInfoResponse) => void;
}

const TYPE_LABELS: Record<string, string> = {
  JET_DIRECT: 'JetDirect',
  IPP: 'IPP',
  LPD: 'LPD',
};

/**
 * 교정출력에 사용할 교정프린터를 선택하는 다이얼로그.
 * 해당 매체에 지정된 사용중(isUse=true)인 프린터만 목록에 표시한다.
 */
export function ProofPrinterSelectDialog({
  open,
  onOpenChange,
  mediaUid,
  onConfirm,
}: ProofPrinterSelectDialogProps): React.ReactElement {
  const [printers, setPrinters] = React.useState<PrinterInfoResponse[]>([]);
  const [selectedUid, setSelectedUid] = React.useState<string>('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !mediaUid) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelectedUid('');
    void (async (): Promise<void> => {
      try {
        const result = await fetchApi<{ items: PrinterInfoResponse[] }>(
          `/code/printer-info${buildQueryString({ mediaUid, isUse: true, sortBy: 'sort', sortOrder: 'asc' })}`,
        );
        if (!cancelled && result) {
          setPrinters(result.items);
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, '교정프린터 목록을 불러올 수 없습니다.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return (): void => {
      cancelled = true;
    };
  }, [open, mediaUid]);

  const selectedPrinter = printers.find((p) => p.uid === selectedUid) ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader>
          <DialogTitle>교정출력</DialogTitle>
          <DialogDescription>교정출력할 프린터를 선택하세요.</DialogDescription>
        </DialogHeader>

        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
            불러오는 중...
          </div>
        ) : printers.length === 0 ? (
          <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
            등록된 교정프린터가 없습니다.
          </div>
        ) : (
          <RadioGroup value={selectedUid} onValueChange={setSelectedUid} className="max-h-[40vh] overflow-y-auto">
            {printers.map((printer) => (
              <div key={printer.uid} className="flex items-center gap-3 rounded-md border p-3 hover:bg-accent/50">
                <RadioGroupItem value={printer.uid} id={`proof-printer-${printer.uid}`} />
                <Label htmlFor={`proof-printer-${printer.uid}`} className="flex-1 cursor-pointer">
                  <span className="font-medium">{printer.name}</span>
                </Label>
              </div>
            ))}
          </RadioGroup>
        )}

        <DialogFooter className="flex-row justify-end gap-3 sm:gap-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button onClick={() => selectedPrinter && onConfirm(selectedPrinter)} disabled={!selectedPrinter}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}