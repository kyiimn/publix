import * as React from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import type {
  BookNumberingOptions,
  BookPageOrderPolicy,
} from 'layout-element/react';
import { useBookContext } from '../../contexts';

const PAGE_ORDER_ITEMS: readonly { value: BookPageOrderPolicy; label: string }[] = [
  { value: 'continue-from-previous', label: '이전 문서에서 계속' },
  { value: 'continue-on-next-odd', label: '다음 홀수 쪽에서 시작' },
  { value: 'continue-on-next-even', label: '다음 짝수 쪽에서 시작' },
];

const PAGE_COUNT_SCOPE_ITEMS: readonly { value: 'book' | 'document'; label: string }[] = [
  { value: 'book', label: '북 전체' },
  { value: 'document', label: '문서' },
];

export type BookNumberingDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** 북 전역 번호 매기기 옵션 다이얼로그. */
export const BookNumberingDialog: React.FC<BookNumberingDialogProps> = ({ open, onOpenChange }) => {
  const ctx = useBookContext();
  const book = ctx?.book ?? null;
  const saveBook = ctx?.saveBook;
  const [pageOrder, setPageOrder] = React.useState<BookPageOrderPolicy>('continue-from-previous');
  const [insertBlankPage, setInsertBlankPage] = React.useState(false);
  const [autoUpdate, setAutoUpdate] = React.useState(true);
  const [pageCountScope, setPageCountScope] = React.useState<'book' | 'document'>('book');
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const wasOpenRef = React.useRef(false);

  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened || book === null) return;
    const opts = book.numberingOptions;
    setPageOrder(opts?.pageOrder ?? 'continue-from-previous');
    setInsertBlankPage(opts?.insertBlankPage === true);
    setAutoUpdate(opts?.autoUpdatePageAndSectionNumbers !== false);
    setPageCountScope(opts?.pageCountScope ?? 'book');
    setError(null);
  }, [open, book]);

  const handleSave = async (): Promise<void> => {
    if (book === null || saveBook === undefined || saving) return;
    setError(null);
    setSaving(true);
    try {
      const numberingOptions: BookNumberingOptions = {
        pageOrder,
        insertBlankPage,
        autoUpdatePageAndSectionNumbers: autoUpdate,
        pageCountScope,
      };
      await saveBook({ ...book, numberingOptions });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '북 번호 옵션을 저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>북 번호 매기기</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2 text-xs">
          <div className="space-y-1">
            <Label className="text-xs">페이지 번호 연속 규칙</Label>
            <Select
              value={pageOrder}
              items={PAGE_ORDER_ITEMS}
              onValueChange={(v) => setPageOrder((v as BookPageOrderPolicy) ?? 'continue-from-previous')}
            >
              <SelectTrigger aria-label="페이지 번호 연속 규칙">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_ORDER_ITEMS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="book-numbering-insert-blank"
              checked={insertBlankPage}
              onCheckedChange={(v) => setInsertBlankPage(v === true)}
            />
            <Label htmlFor="book-numbering-insert-blank" className="text-xs font-normal">
              자동 빈 페이지 삽입
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="book-numbering-auto-update"
              checked={autoUpdate}
              onCheckedChange={(v) => setAutoUpdate(v === true)}
            />
            <Label htmlFor="book-numbering-auto-update" className="text-xs font-normal">
              페이지·섹션·챕터 번호 자동 갱신
            </Label>
          </div>
          <p className="text-[11px] text-muted-foreground">
            끄면 페이지·섹션·챕터 번호는 [번호 갱신]으로만 반영됩니다. TOC·색인·상호참조는
            수동 편집이 보존되며 [목차 업데이트]·[북 전체 갱신]을 명시적으로 실행할 때만 재생성됩니다.
          </p>
          <div className="space-y-1">
            <Label className="text-xs">전체 쪽수 기준</Label>
            <Select
              value={pageCountScope}
              items={PAGE_COUNT_SCOPE_ITEMS}
              onValueChange={(v) => setPageCountScope((v as 'book' | 'document') ?? 'book')}
            >
              <SelectTrigger aria-label="전체 쪽수 기준">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_COUNT_SCOPE_ITEMS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {error !== null && <div className="text-destructive">{error}</div>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button size="sm" disabled={saving} onClick={() => void handleSave()}>
            저장
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
