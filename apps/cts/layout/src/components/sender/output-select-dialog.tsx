import * as React from 'react';
import type { PrintControlRow, OutputInfoResponse } from '@publix/cts-dto';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Button,
  RadioGroup,
  RadioGroupItem,
  Label,
} from '@publix/ui';
import { fetchApi, getErrorMessage } from '@publix/core';

interface OutputSelectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  row: PrintControlRow | null;
  onAssigned: () => void;
}

const FORMAT_LABELS = {
  enablePdf: 'PDF',
  enablePressPdf: '인쇄용 PDF',
  enableTiff: 'TIFF',
} as const;

const MARK_LABELS = {
  enableCropMarks: '재단선',
  enableBleedMarks: '도련선',
} as const;

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

/**
 * Format the enabled output types and print mark options as a label.
 * @param info - OutputInfo row
 * @returns e.g. "PDF, TIFF (재단선·도련선)"
 */
const formatTypes = (info: OutputInfoResponse): string => {
  const types: string[] = [];
  if (info.enablePdf) types.push(FORMAT_LABELS.enablePdf);
  if (info.enablePressPdf) types.push(FORMAT_LABELS.enablePressPdf);
  if (info.enableTiff) types.push(FORMAT_LABELS.enableTiff);
  const marks: string[] = [];
  if (info.enableCropMarks) marks.push(MARK_LABELS.enableCropMarks);
  if (info.enableBleedMarks) marks.push(MARK_LABELS.enableBleedMarks);
  const typeText = types.length > 0 ? types.join(', ') : '—';
  return marks.length > 0 ? `${typeText} (${marks.join('·')})` : typeText;
};

export function OutputSelectDialog({
  open,
  onOpenChange,
  row,
  onAssigned,
}: OutputSelectDialogProps): React.ReactElement {
  const [outputs, setOutputs] = React.useState<OutputInfoResponse[]>([]);
  const [selectedUid, setSelectedUid] = React.useState<string>('');
  const [loading, setLoading] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelectedUid('');
    void (async () => {
      try {
        const result = await fetchApi<{ items: OutputInfoResponse[] }>('/admin/output?limit=100&sortBy=name&sortOrder=asc');
        if (!cancelled && result) {
          setOutputs(result.items);
          if (row?.outputInfoUid) {
            setSelectedUid(row.outputInfoUid);
          }
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, '출력 대상 목록을 불러올 수 없습니다.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, row?.outputInfoUid]);

  const handleSubmit = (): void => {
    if (!row) return;
    setSubmitting(true);
    setError(null);
    void (async () => {
      try {
        await fetchApi('/print-control/sender/assign-output', {
          method: 'POST',
          body: JSON.stringify({
            publishUid: row.publishUid,
            planUid: row.pagePlanUid,
            editionUid: row.editionUid,
            adRegionUid: row.adRegionUid ?? null,
            outputInfoUid: selectedUid || null,
          }),
        });
        onAssigned();
        onOpenChange(false);
      } catch (err) {
        setError(getErrorMessage(err, '출력 대상을 지정할 수 없습니다.'));
      } finally {
        setSubmitting(false);
      }
    })();
  };

  const title = row
    ? `${row.sectionName}${row.sectionPage}면 · ${COLOR_TYPE_LABELS[row.colorType] ?? row.colorType} · ${row.regionName}${row.adRegionName ? ` · ${row.adRegionName}` : ''}`
    : '출력 대상 지정';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>출력 대상 지정</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>

        {error && (
          <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
            불러오는 중...
          </div>
        ) : outputs.length === 0 ? (
          <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
            등록된 출력 대상이 없습니다.
          </div>
        ) : (
          <RadioGroup value={selectedUid} onValueChange={setSelectedUid} className="max-h-[40vh] overflow-y-auto">
            {outputs.map((info) => (
              <div key={info.uid} className="flex items-center gap-3 border p-3 hover:bg-accent/50">
                <RadioGroupItem value={info.uid} id={`output-${info.uid}`} />
                <Label htmlFor={`output-${info.uid}`} className="flex-1 cursor-pointer">
                  <span className="font-medium">{info.name}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{formatTypes(info)}</span>
                </Label>
              </div>
            ))}
          </RadioGroup>
        )}

        <DialogFooter className="flex-row justify-end gap-3 sm:gap-3">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            취소
          </Button>
          <Button onClick={handleSubmit} disabled={submitting || (!selectedUid && !row?.outputInfoUid)}>
            지정
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}