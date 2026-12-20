import * as React from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import type { BookDocumentNumberingOverride } from 'layout-element/react';
import { useBookContext } from '../../contexts';

type BookChapterMode = 'continue' | 'same-as-previous' | 'start-at';

type NumberFormat = 'decimal' | 'decimal-zero' | 'lower-roman' | 'upper-roman' | 'lower-alpha' | 'upper-alpha';

const FORMAT_ITEMS: readonly { value: NumberFormat; label: string }[] = [
  { value: 'decimal', label: '1, 2, 3' },
  { value: 'decimal-zero', label: '01, 02, 03' },
  { value: 'lower-roman', label: 'i, ii, iii' },
  { value: 'upper-roman', label: 'I, II, III' },
  { value: 'lower-alpha', label: 'a, b, c' },
  { value: 'upper-alpha', label: 'A, B, C' },
];

const MAX_PAGE_PREFIX_LENGTH = 8;

const PAGE_MODE_ITEMS: readonly { value: 'auto' | 'start-at'; label: string }[] = [
  { value: 'auto', label: '자동' },
  { value: 'start-at', label: '지정' },
];

const CHAPTER_MODE_ITEMS: readonly { value: BookChapterMode; label: string }[] = [
  { value: 'continue', label: '이어서' },
  { value: 'same-as-previous', label: '이전과 동일' },
  { value: 'start-at', label: '지정' },
];

export type BookDocumentNumberingDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentId: string;
};

/** 개별 문서 번호 오버라이드 다이얼로그. */
export const BookDocumentNumberingDialog: React.FC<BookDocumentNumberingDialogProps> = ({
  open,
  onOpenChange,
  documentId,
}) => {
  const ctx = useBookContext();
  const book = ctx?.book ?? null;
  const saveBook = ctx?.saveBook;
  const entry = book?.documents.find((doc) => doc.id === documentId);

  const [pageMode, setPageMode] = React.useState<'auto' | 'start-at'>('auto');
  const [startPageNumber, setStartPageNumber] = React.useState('1');
  const [pageNumberFormat, setPageNumberFormat] = React.useState<NumberFormat>('decimal');
  const [pageNumberPrefix, setPageNumberPrefix] = React.useState('');
  const [includePrefix, setIncludePrefix] = React.useState(true);
  const [chapterMode, setChapterMode] = React.useState<BookChapterMode>('continue');
  const [startChapterNumber, setStartChapterNumber] = React.useState('1');
  const [chapterNumberFormat, setChapterNumberFormat] = React.useState<NumberFormat>('decimal');
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const wasOpenRef = React.useRef(false);

  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened || entry === undefined) return;
    const n = entry.numbering;
    setPageMode(n?.pageMode ?? 'auto');
    setStartPageNumber(String(n?.startPageNumber ?? 1));
    setPageNumberFormat(n?.pageNumberFormat ?? 'decimal');
    setPageNumberPrefix(n?.pageNumberPrefix ?? '');
    setIncludePrefix(n?.includePrefixInPageNumbers !== false);
    setChapterMode(n?.chapterMode ?? 'continue');
    setStartChapterNumber(String(n?.startChapterNumber ?? 1));
    setChapterNumberFormat(n?.chapterNumberFormat ?? 'decimal');
    setError(null);
  }, [open, entry]);

  const handleSave = async (): Promise<void> => {
    if (book === null || saveBook === undefined || entry === undefined || saving) return;
    const startPage = Number.parseInt(startPageNumber, 10);
    const startChapter = Number.parseInt(startChapterNumber, 10);
    if (pageMode === 'start-at' && (!Number.isFinite(startPage) || startPage < 1)) {
      setError('시작 페이지 번호는 1 이상의 정수여야 합니다.');
      return;
    }
    if (chapterMode === 'start-at' && (!Number.isFinite(startChapter) || startChapter < 1)) {
      setError('시작 챕터 번호는 1 이상의 정수여야 합니다.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const numbering: BookDocumentNumberingOverride = {
        ...(pageMode === 'start-at' && {
          pageMode: 'start-at' as const,
          startPageNumber: startPage,
        }),
        ...(pageNumberFormat !== 'decimal' && { pageNumberFormat }),
        ...(pageNumberPrefix.trim().length > 0 && { pageNumberPrefix: pageNumberPrefix.trim() }),
        ...(includePrefix === false && { includePrefixInPageNumbers: false }),
        ...(chapterMode !== 'continue' && { chapterMode }),
        ...(chapterMode === 'start-at' && { startChapterNumber: startChapter }),
        ...(chapterNumberFormat !== 'decimal' && { chapterNumberFormat }),
      };
      const documents = book.documents.map((doc) => {
        if (doc.id !== documentId) return doc;
        const { numbering: _old, ...rest } = doc;
        return Object.keys(numbering).length > 0 ? { ...rest, numbering } : rest;
      });
      await saveBook({ ...book, documents });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '문서 번호 옵션을 저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>문서 번호 매기기</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">페이지 번호 모드</Label>
              <Select
                value={pageMode}
                items={PAGE_MODE_ITEMS}
                onValueChange={(v) => setPageMode((v as 'auto' | 'start-at') ?? 'auto')}
              >
                <SelectTrigger aria-label="페이지 번호 모드">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAGE_MODE_ITEMS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="book-doc-start-page" className="text-xs">시작 페이지 번호</Label>
              <Input
                id="book-doc-start-page"
                type="number"
                min={1}
                value={startPageNumber}
                onChange={(e) => setStartPageNumber(e.target.value)}
                disabled={pageMode !== 'start-at'}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">페이지 번호 서식</Label>
              <Select
                value={pageNumberFormat}
                items={FORMAT_ITEMS}
                onValueChange={(v) => setPageNumberFormat((v as NumberFormat) ?? 'decimal')}
              >
                <SelectTrigger aria-label="페이지 번호 서식">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FORMAT_ITEMS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="book-doc-page-prefix" className="text-xs">페이지 번호 접두사</Label>
              <Input
                id="book-doc-page-prefix"
                value={pageNumberPrefix}
                maxLength={MAX_PAGE_PREFIX_LENGTH}
                onChange={(e) => setPageNumberPrefix(e.target.value)}
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="book-doc-include-prefix"
              checked={includePrefix}
              onCheckedChange={(v) => setIncludePrefix(v === true)}
            />
            <Label htmlFor="book-doc-include-prefix" className="text-xs">
              페이지 번호에 접두사 포함
            </Label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">챕터 번호 모드</Label>
              <Select
                value={chapterMode}
                items={CHAPTER_MODE_ITEMS}
                onValueChange={(v) => setChapterMode((v as BookChapterMode) ?? 'continue')}
              >
                <SelectTrigger aria-label="챕터 번호 모드">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHAPTER_MODE_ITEMS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="book-doc-start-chapter" className="text-xs">시작 챕터 번호</Label>
              <Input
                id="book-doc-start-chapter"
                type="number"
                min={1}
                value={startChapterNumber}
                onChange={(e) => setStartChapterNumber(e.target.value)}
                disabled={chapterMode !== 'start-at'}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">챕터 번호 서식</Label>
              <Select
                value={chapterNumberFormat}
                items={FORMAT_ITEMS}
                onValueChange={(v) => setChapterNumberFormat((v as NumberFormat) ?? 'decimal')}
              >
                <SelectTrigger aria-label="챕터 번호 서식">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FORMAT_ITEMS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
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
