import * as React from 'react';
import {
  Button,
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
import type { DocumentData, IndexPageRangeType, IndexTopicData } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';

export type IndexReferenceDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

const PAGE_RANGE_TYPES: readonly { value: IndexPageRangeType; label: string }[] = [
  { value: 'currentPage', label: '현재 페이지' },
  { value: 'toNextStyleChange', label: '다음 스타일 변경까지' },
  { value: 'toNextUseOfStyle', label: '지정 스타일 다음 사용까지' },
  { value: 'toEndOfStory', label: '스토리 끝까지' },
  { value: 'toEndOfDocument', label: '문서 끝까지' },
  { value: 'forNextParagraphs', label: '다음 N개 단락' },
  { value: 'forNextPages', label: '다음 N페이지' },
  { value: 'suppressPageNumber', label: '페이지 번호 표시 안 함' },
];

export const IndexReferenceDialog: React.FC<IndexReferenceDialogProps> = ({
  open,
  onOpenChange,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const [level1, setLevel1] = React.useState('');
  const [level2, setLevel2] = React.useState('');
  const [level3, setLevel3] = React.useState('');
  const [level4, setLevel4] = React.useState('');
  const [sortBy1, setSortBy1] = React.useState('');
  const [pageRangeType, setPageRangeType] = React.useState<IndexPageRangeType>('currentPage');
  const [pageRangeStyleName, setPageRangeStyleName] = React.useState('');
  const [pageRangeCountStr, setPageRangeCountStr] = React.useState('1');

  const paragraphStyles = React.useMemo(
    () => (pageData?.styles ?? []).filter((s) => s.type !== 'character').map((s) => s.name),
    [pageData?.styles],
  );
  const paragraphStyleItems = React.useMemo(
    () => paragraphStyles.map((n) => ({ value: n, label: n })),
    [paragraphStyles],
  );

  React.useEffect(() => {
    if (!open) return;
    setLevel1('');
    setLevel2('');
    setLevel3('');
    setLevel4('');
    setSortBy1('');
    setPageRangeType('currentPage');
    setPageRangeStyleName(paragraphStyles[0] ?? '');
    setPageRangeCountStr('1');
  }, [open, paragraphStyles]);

  const canSubmit =
    Boolean(editManager?.focusedTextFrame) &&
    level1.trim().length > 0 &&
    (pageRangeType !== 'toNextUseOfStyle' || pageRangeStyleName.length > 0);

  const handleSubmit = (): void => {
    const l1 = level1.trim();
    if (!l1 || !canSubmit) return;
    const l2 = level2.trim();
    const l3 = level3.trim();
    const l4 = level4.trim();
    const s1 = sortBy1.trim();

    const existing = (pageData?.indexTopics ?? []).find(
      (t) =>
        t.levels[0] === l1 &&
        (t.levels[1] ?? '') === l2 &&
        (t.levels[2] ?? '') === l3 &&
        (t.levels[3] ?? '') === l4,
    );

    const levels: [string, string?, string?, string?] = [
      l1,
      l2 || undefined,
      l3 || undefined,
      l4 || undefined,
    ];
    const topic: IndexTopicData = existing
      ? {
          ...existing,
          ...(s1.length > 0 && {
            sortBy: [s1, existing.sortBy?.[1], existing.sortBy?.[2], existing.sortBy?.[3]],
          }),
        }
      : {
          id: `it-${crypto.randomUUID()}`,
          levels,
          ...(s1.length > 0 && { sortBy: [s1] }),
        };

    const pageRangeCount = Math.max(1, Number.parseInt(pageRangeCountStr, 10) || 1);
    editManager?.upsertIndexTopicAndInsertMarker(topic, {
      pageRangeType,
      ...(pageRangeType === 'toNextUseOfStyle' &&
        pageRangeStyleName.length > 0 && { pageRangeStyleName }),
      ...((pageRangeType === 'forNextParagraphs' || pageRangeType === 'forNextPages') && {
        pageRangeCount,
      }),
    });

    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>새 색인 항목 추가</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">주제 수준 1 (필수)</Label>
              <Input
                value={level1}
                onChange={(e) => setLevel1(e.target.value)}
                placeholder="예: 타이포그래피"
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">수준 2 (선택)</Label>
              <Input
                value={level2}
                onChange={(e) => setLevel2(e.target.value)}
                placeholder="예: 커닝"
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">수준 3 (선택)</Label>
              <Input
                value={level3}
                onChange={(e) => setLevel3(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">수준 4 (선택)</Label>
              <Input
                value={level4}
                onChange={(e) => setLevel4(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">정렬 기준 (선택, 비워두면 수준 1 기준)</Label>
            <Input
              value={sortBy1}
              onChange={(e) => setSortBy1(e.target.value)}
              placeholder="예: 한글 발음/정렬 키"
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs">페이지 범위 유형</Label>
            <Select
              value={pageRangeType}
              items={PAGE_RANGE_TYPES}
              onValueChange={(v) => setPageRangeType(v as IndexPageRangeType)}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_RANGE_TYPES.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {pageRangeType === 'toNextUseOfStyle' && (
            <div className="space-y-1">
              <Label className="text-xs">대상 단락 스타일</Label>
              {paragraphStyleItems.length === 0 ? (
                <div className="rounded border border-dashed px-2 py-1.5 text-muted-foreground">
                  문서에 단락 스타일이 없습니다.
                </div>
              ) : (
                <Select
                  value={pageRangeStyleName}
                  items={paragraphStyleItems}
                  onValueChange={(v) => setPageRangeStyleName(v ?? '')}
                >
                  <SelectTrigger className="h-8 text-xs">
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
              )}
            </div>
          )}

          {(pageRangeType === 'forNextParagraphs' || pageRangeType === 'forNextPages') && (
            <div className="space-y-1">
              <Label className="text-xs">범위 수(N)</Label>
              <Input
                type="number"
                min={1}
                value={pageRangeCountStr}
                onChange={(e) => setPageRangeCountStr(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button size="sm" disabled={!canSubmit} onClick={handleSubmit}>
            추가
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
