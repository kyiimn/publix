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
import { NORMAL_TAB_CHAR } from 'layout-element/react';
import type {
  DocumentData,
  TocEntryMapping,
  TocPageNumberPosition,
  TocStyleDefinition,
} from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { Plus, Trash2 } from 'lucide-react';

export type TocStyleDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
  initialStyle?: TocStyleDefinition | undefined;
};

const PAGE_NUMBER_POSITION_ITEMS: readonly { value: TocPageNumberPosition; label: string }[] = [
  { value: 'after', label: '항목 뒤' },
  { value: 'before', label: '항목 앞' },
  { value: 'none', label: '번호 없음' },
];

const encodeSep = (s: string): string => s.replace(/\t/g, '\\t').replaceAll(NORMAL_TAB_CHAR, '\\t');
const decodeSep = (s: string): string => s.replace(/\\t/g, NORMAL_TAB_CHAR);

type DraftTocEntry = TocEntryMapping & { _key: string };

export const TocStyleDialog: React.FC<TocStyleDialogProps> = ({
  open,
  onOpenChange,
  pageData,
  initialStyle,
}) => {
  const editManager = useEditManagerContext();
  const paragraphStyles = React.useMemo(
    () => (pageData?.styles ?? []).filter((s) => s.type !== 'character').map((s) => s.name),
    [pageData?.styles],
  );
  const paragraphStyleItems = React.useMemo(
    () => paragraphStyles.map((n) => ({ value: n, label: n })),
    [paragraphStyles],
  );

  const [name, setName] = React.useState('기본 목차');
  const [title, setTitle] = React.useState('목차');
  const [titleStyleName, setTitleStyleName] = React.useState('__none__');
  const [entries, setEntries] = React.useState<DraftTocEntry[]>([]);
  const [replaceExisting, setReplaceExisting] = React.useState(true);
  const [includeHidden, setIncludeHidden] = React.useState(false);
  const [includeListNumbering, setIncludeListNumbering] = React.useState(true);
  const [createTextAnchors, setCreateTextAnchors] = React.useState(false);
  const [createPdfBookmarks, setCreatePdfBookmarks] = React.useState(true);

  React.useEffect(() => {
    if (!open) return;
    if (initialStyle) {
      setName(initialStyle.name);
      setTitle(initialStyle.title);
      setTitleStyleName(initialStyle.titleStyleName ?? '__none__');
      setEntries(initialStyle.entries.map((e) => ({ ...e, _key: crypto.randomUUID() })));
      setReplaceExisting(initialStyle.replaceExisting !== false);
      setIncludeHidden(initialStyle.includeHidden === true);
      setIncludeListNumbering(initialStyle.includeListNumbering !== false);
      setCreateTextAnchors(initialStyle.createTextAnchors === true);
      setCreatePdfBookmarks(initialStyle.createPdfBookmarks !== false);
    } else {
      setName('새 목차 스타일');
      setTitle('목차');
      setTitleStyleName('__none__');
      setEntries([]);
      setReplaceExisting(true);
      setIncludeHidden(false);
      setIncludeListNumbering(true);
      setCreateTextAnchors(false);
      setCreatePdfBookmarks(true);
    }
  }, [open, initialStyle]);

  const titleStyleItems = React.useMemo(
    () => [{ value: '__none__', label: '없음 (기본 스타일)' }, ...paragraphStyleItems],
    [paragraphStyleItems],
  );

  const handleAddEntry = (): void => {
    const first = paragraphStyles[0];
    if (!first) return;
    setEntries((prev) => [
      ...prev,
      {
        _key: crypto.randomUUID(),
        sourceStyleName: first,
        level: Math.min(9, prev.length + 1),
        pageNumberPosition: 'after',
        betweenEntryAndNumber: NORMAL_TAB_CHAR,
      },
    ]);
  };

  const handleSave = (): void => {
    const trimmedName = name.trim();
    if (!trimmedName || entries.length === 0) return;
    const style: TocStyleDefinition = {
      id: initialStyle?.id ?? `toc-${crypto.randomUUID()}`,
      name: trimmedName,
      title,
      ...(titleStyleName !== '__none__' && { titleStyleName }),
      entries: entries.map(({ _key, ...rest }) => rest),
      replaceExisting,
      includeHidden,
      includeListNumbering,
      createTextAnchors,
      createPdfBookmarks,
    };
    editManager?.upsertTocStyle(style);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{initialStyle ? '목차 스타일 편집' : '새 목차 스타일'}</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">목차 스타일 이름</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">목차 제목</Label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">제목 단락 스타일</Label>
            <Select
              value={titleStyleName}
              items={titleStyleItems}
              onValueChange={(v) => setTitleStyleName(v ?? '__none__')}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {titleStyleItems.map((it) => (
                  <SelectItem key={it.value} value={it.value}>
                    {it.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs">포함할 단락 스타일</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                disabled={paragraphStyles.length === 0}
                onClick={handleAddEntry}
              >
                <Plus className="mr-1 size-3" />
                스타일 추가
              </Button>
            </div>
            <div className="max-h-48 space-y-1.5 overflow-auto rounded border p-2">
              {entries.length === 0 ? (
                <div className="py-3 text-center text-muted-foreground">
                  {paragraphStyles.length === 0
                    ? '먼저 문서에 단락 스타일을 정의하세요.'
                    : '포함할 스타일이 없습니다.'}
                </div>
              ) : (
                entries.map((entry) => (
                  <div
                    key={entry._key}
                    className="grid grid-cols-[1fr_64px_92px_72px_28px] items-center gap-1.5"
                  >
                    <Select
                      value={entry.sourceStyleName}
                      items={paragraphStyleItems}
                      onValueChange={(v) => {
                        if (!v) return;
                        setEntries((prev) =>
                          prev.map((x) =>
                            x._key === entry._key ? { ...x, sourceStyleName: v } : x,
                          ),
                        );
                      }}
                    >
                      <SelectTrigger className="h-7 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {paragraphStyleItems.map((it) => (
                          <SelectItem key={it.value} value={it.value}>
                            {it.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Input
                      type="number"
                      min={1}
                      max={9}
                      value={entry.level}
                      onChange={(e) => {
                        const lvl = Math.max(1, Math.min(9, Number.parseInt(e.target.value, 10) || 1));
                        setEntries((prev) =>
                          prev.map((x) => (x._key === entry._key ? { ...x, level: lvl } : x)),
                        );
                      }}
                      className="h-7 text-xs"
                      title="수준(1-9)"
                    />

                    <Select
                      value={entry.pageNumberPosition ?? 'after'}
                      items={PAGE_NUMBER_POSITION_ITEMS}
                      onValueChange={(v) => {
                        if (!v) return;
                        setEntries((prev) =>
                          prev.map((x) =>
                            x._key === entry._key
                              ? { ...x, pageNumberPosition: v as TocPageNumberPosition }
                              : x,
                          ),
                        );
                      }}
                    >
                      <SelectTrigger className="h-7 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PAGE_NUMBER_POSITION_ITEMS.map((it) => (
                          <SelectItem key={it.value} value={it.value}>
                            {it.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Input
                      value={encodeSep(entry.betweenEntryAndNumber ?? NORMAL_TAB_CHAR)}
                      placeholder="\\t"
                      title="항목과 페이지 번호 사이 구분자 (\\t = 탭)"
                      onChange={(e) => {
                        const sep = decodeSep(e.target.value);
                        setEntries((prev) =>
                          prev.map((x) =>
                            x._key === entry._key ? { ...x, betweenEntryAndNumber: sep } : x,
                          ),
                        );
                      }}
                      className="h-7 text-xs"
                    />

                    <Button
                      size="sm"
                      variant="ghost"
                      className="size-7 p-0"
                      onClick={() => setEntries((prev) => prev.filter((x) => x._key !== entry._key))}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 border-t pt-2">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={replaceExisting}
                onCheckedChange={(v) => setReplaceExisting(v === true)}
              />
              <span>기존 목차 바꾸기</span>
            </label>
            <label className="flex items-center gap-2">
              <Checkbox
                checked={createPdfBookmarks}
                onCheckedChange={(v) => setCreatePdfBookmarks(v === true)}
              />
              <span>PDF 책갈피 만들기</span>
            </label>
            <label className="flex items-center gap-2">
              <Checkbox
                checked={createTextAnchors}
                onCheckedChange={(v) => setCreateTextAnchors(v === true)}
              />
              <span>원본 단락에 텍스트 앵커 만들기</span>
            </label>
            <label className="flex items-center gap-2">
              <Checkbox
                checked={includeListNumbering}
                onCheckedChange={(v) => setIncludeListNumbering(v === true)}
              />
              <span>단락 번호 포함</span>
            </label>
            <label className="flex items-center gap-2">
              <Checkbox
                checked={includeHidden}
                onCheckedChange={(v) => setIncludeHidden(v === true)}
              />
              <span>숨겨진 프레임 포함</span>
            </label>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button
            size="sm"
            disabled={name.trim().length === 0 || entries.length === 0}
            onClick={handleSave}
          >
            저장
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
