import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import { PatternPreview } from '@/components/editor/pattern-preview';
import { Textarea } from '../ui/textarea';

const FONT_WEIGHT_LABELS: Record<number, string> = {
  100: '100 (Thin)',
  200: '200 (ExtraLight)',
  300: '300 (Light)',
  400: '400 (Regular)',
  500: '500 (Medium)',
  600: '600 (SemiBold)',
  700: '700 (Bold)',
  800: '800 (ExtraBold)',
  900: '900 (Black)',
};

const TEXT_ALIGN_LABELS: Record<string, string> = {
  left: '왼쪽',
  right: '오른쪽',
  center: '가운데',
  justify: '양쪽',
};

const VERTICAL_ALIGN_LABELS: Record<string, string> = {
  top: '위',
  center: '가운데',
  bottom: '아래',
};

const formatPercent = (value: number | undefined): string =>
  value != null ? `${(value * 100).toFixed(0)}%` : '-';

const formatMm = (value: number | undefined): string =>
  value != null ? `${value}mm` : '-';

const formatLabel = (value: string | undefined, labels: Record<string, string>): string =>
  value != null ? (labels[value] ?? value) : '-';

type BriefingRowProps = {
  label: string;
  value: string;
};

function BriefingRow({ label, value }: BriefingRowProps): React.ReactElement {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="text-right font-mono text-foreground">{value}</span>
    </div>
  );
}

type CombinedStyle = Partial<TextStyle> & Partial<ParagraphStyle>;

const TextStyleBriefing = ({ textStyle }: { textStyle: CombinedStyle }): React.ReactElement => {
  const lineHeightMm = textStyle.fontSize != null && textStyle.lineGap != null
    ? textStyle.fontSize * textStyle.lineGap
    : null;

  return (
    <>
      <BriefingRow label="글꼴" value={textStyle.fontFamily ?? '-'} />
      <BriefingRow label="굵기" value={formatLabel(
        textStyle.fontWeight != null ? String(textStyle.fontWeight) : undefined,
        FONT_WEIGHT_LABELS,
      )} />
      <BriefingRow label="스타일" value={textStyle.fontStyle ?? '-'} />
      <BriefingRow label="글자크기" value={formatMm(textStyle.fontSize)} />
      <BriefingRow label="장평" value={formatPercent(textStyle.widthRatio)} />
      <BriefingRow label="자간" value={formatPercent(textStyle.letterSpacing)} />
      <BriefingRow label="공백비율" value={formatPercent(textStyle.spaceRatio)} />
      <BriefingRow label="들여쓰기" value={formatPercent(textStyle.indent)} />
      <BriefingRow label="색상" value={textStyle.color ?? '-'} />
      <div className="border-t my-1" />
      <BriefingRow label="행간" value={formatPercent(textStyle.lineGap)} />
      <BriefingRow label="행높이" value={lineHeightMm != null ? `${lineHeightMm.toFixed(1)}mm` : '-'} />
      <BriefingRow label="수평정렬" value={formatLabel(textStyle.textAlign, TEXT_ALIGN_LABELS)} />
      <BriefingRow label="수직정렬" value={formatLabel(textStyle.verticalAlign, VERTICAL_ALIGN_LABELS)} />
    </>
  );
};

const EMPTY_FORM = { title: '', description: '' };

export type StylePatternDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  textStyle: Partial<TextStyle>;
  paragraphStyle: Partial<ParagraphStyle>;
  onSubmit: (title: string, description: string) => Promise<void>;
  onCancel: () => void;
  initialTitle?: string;
  initialDescription?: string;
  /** 'create' (기본값) 또는 'edit' */
  mode?: 'create' | 'edit';
  /** 편집 모드일 때 상단에 표시할 UID */
  uid?: string;
};

export function StylePatternDialog({
  open,
  onOpenChange,
  textStyle,
  paragraphStyle,
  onSubmit,
  onCancel,
  initialTitle = '',
  initialDescription = '',
  mode = 'create',
  uid,
}: StylePatternDialogProps): React.ReactElement {
  const [form, setForm] = React.useState(EMPTY_FORM);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setForm({ title: initialTitle, description: initialDescription });
      setError(null);
      setSubmitting(false);
    } else {
      setForm(EMPTY_FORM);
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  const combinedStyle = React.useMemo<CombinedStyle>(
    () => ({ ...textStyle, ...paragraphStyle }),
    [textStyle, paragraphStyle],
  );

  const handleSubmit = React.useCallback(async (): Promise<void> => {
    if (!form.title.trim()) {
      setError('제목을 입력해주세요.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(form.title.trim(), form.description.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장에 실패했습니다.');
      setSubmitting(false);
    }
  }, [form, onSubmit]);

  const handleOpenChange = React.useCallback((next: boolean): void => {
    if (!next) {
      onCancel();
    } else {
      onOpenChange(next);
    }
  }, [onCancel, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{mode === 'edit' ? '스타일 패턴 편집' : '스타일 패턴 등록'}</DialogTitle>
          <DialogDescription>현재 텍스트 스타일을 패턴으로 저장합니다.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-4 py-2 min-h-75">
          <div className="flex shrink-0 flex-col gap-4">
            {mode === 'edit' && uid && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="style-pattern-uid">UID</Label>
                <Input id="style-pattern-uid" value={uid} disabled />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="style-pattern-title">제목</Label>
              <Input
                id="style-pattern-title"
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="패턴 이름"
                maxLength={128}
                disabled={submitting}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="style-pattern-description">설명</Label>
              <Textarea
                id="style-pattern-description"
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="설명 (선택)"
                maxLength={4096}
                disabled={submitting}
              />
            </div>
            <div className="rounded-md border bg-muted/30 p-3">
              <div className="mb-2 text-xs font-medium text-muted-foreground">스타일 브리핑</div>
              <TextStyleBriefing textStyle={combinedStyle} />
            </div>
            {error && (
              <div className="text-sm text-destructive">{error}</div>
            )}
          </div>
          <div className="flex flex-1 min-w-0 items-center justify-center overflow-hidden rounded-md bg-muted/20">
            <PatternPreview
              textStyle={textStyle}
              paragraphStyle={paragraphStyle}
              className="w-125 h-140"
              initialZoomMode="width"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={submitting}>
            취소
          </Button>
          <Button onClick={handleSubmit} disabled={submitting || !form.title.trim()}>
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}