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
  UnitInput,
} from '@publix/ui';
import type { DocumentData, IndexPageRangeType, IndexTopicData } from 'layout-element/react';
import { buildProperNameIndexKey } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { PAGE_RANGE_OPTIONS } from './index-page-range-options';
import { NONE_STYLE_VALUE, getDocumentStyleItems, toOptionalStyleName } from './index-style-options';

export type IndexReferenceDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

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
  const [sortBy, setSortBy] = React.useState<[string, string, string, string]>(['', '', '', '']);
  const [pageRangeType, setPageRangeType] = React.useState<IndexPageRangeType>('currentPage');
  const [pageRangeStyleName, setPageRangeStyleName] = React.useState('');
  const [pageRangeCount, setPageRangeCount] = React.useState(1);
  const [numberStyleOverride, setNumberStyleOverride] = React.useState(NONE_STYLE_VALUE);
  const [addAllNotice, setAddAllNotice] = React.useState<string | null>(null);

  const paragraphStyleItems = React.useMemo(
    () => getDocumentStyleItems(pageData, 'paragraph'),
    [pageData],
  );
  const characterStyleItems = React.useMemo(
    () => getDocumentStyleItems(pageData, 'character', { includeNone: true, noneLabel: '기본 문자 스타일' }),
    [pageData],
  );

  React.useEffect(() => {
    if (!open) return;
    setLevel1(editManager?.focusedSelectionText ?? '');
    setLevel2('');
    setLevel3('');
    setLevel4('');
    setSortBy(['', '', '', '']);
    setPageRangeType('currentPage');
    setPageRangeStyleName(paragraphStyleItems[0]?.value ?? '');
    setPageRangeCount(1);
    setNumberStyleOverride(NONE_STYLE_VALUE);
    setAddAllNotice(null);
  }, [open, paragraphStyleItems, editManager]);

  const canSubmit =
    Boolean(editManager?.focusedTextFrame) &&
    !editManager?.focusedNote &&
    level1.trim().length > 0 &&
    (pageRangeType !== 'toNextUseOfStyle' || pageRangeStyleName.length > 0);

  const buildTopic = (): IndexTopicData | null => {
    const l1 = level1.trim();
    if (l1.length === 0) return null;
    const l2 = level2.trim();
    const l3 = level3.trim();
    const l4 = level4.trim();
    const s1 = sortBy[0].trim();
    const s2 = sortBy[1].trim();
    const s3 = sortBy[2].trim();
    const s4 = sortBy[3].trim();

    const existing = (pageData?.indexTopics ?? []).find(
      (t) =>
        t.levels[0] === l1 &&
        (t.levels[1] ?? '') === l2 &&
        (t.levels[2] ?? '') === l3 &&
        (t.levels[3] ?? '') === l4,
    );

    const levels: [string, string?, string?, string?] = [l1];
    if (l2) levels.push(l2);
    if (l3) levels.push(l3);
    if (l4) levels.push(l4);
    const buildSortBy = (base?: [string?, string?, string?, string?]): [string?, string?, string?, string?] | undefined => {
      const next: [string?, string?, string?, string?] = [
        s1 || base?.[0],
        s2 || base?.[1],
        s3 || base?.[2],
        s4 || base?.[3],
      ];
      return next.some((v) => v !== undefined) ? next : undefined;
    };
    const nextSortBy = buildSortBy(existing?.sortBy);
    return existing
      ? {
          ...existing,
          ...(nextSortBy !== undefined && { sortBy: nextSortBy }),
        }
      : {
          id: `it-${crypto.randomUUID()}`,
          levels,
          ...(nextSortBy !== undefined && { sortBy: nextSortBy }),
        };
  };

  const handleSubmit = (): void => {
    if (!canSubmit) return;
    const topic = buildTopic();
    if (topic === null) return;

    const nextNumberStyle = toOptionalStyleName(numberStyleOverride);
    const pageRangeCountValue = Math.max(1, Math.round(pageRangeCount) || 1);
    editManager?.upsertIndexTopicAndInsertMarker(topic, {
      pageRangeType,
      ...(pageRangeType === 'toNextUseOfStyle' &&
        pageRangeStyleName.length > 0 && { pageRangeStyleName }),
      ...((pageRangeType === 'forNextParagraphs' || pageRangeType === 'forNextPages') && {
        pageRangeCount: pageRangeCountValue,
      }),
      ...(nextNumberStyle !== undefined && { numberStyleOverride: nextNumberStyle }),
    });

    onOpenChange(false);
  };

  const handleProperName = (): void => {
    const key = buildProperNameIndexKey(level1.trim());
    if (key === null) return;
    setLevel1(key.display);
    setSortBy((prev) => [key.sortBy, prev[1], prev[2], prev[3]]);
  };

  const handleAddAll = (): void => {
    const l1 = level1.trim();
    if (!l1) return;
    const topic = buildTopic();
    if (topic === null) return;
    const count =
      editManager?.upsertIndexTopicAndInsertMarkersForAllOccurrences(topic, l1, {
        wholeWord: true,
        caseSensitive: true,
      }) ?? 0;
    if (count === 0) {
      setAddAllNotice(`"${l1}"와 일치하는 본문 텍스트를 찾지 못했습니다.`);
      return;
    }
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
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">수준 2 (선택)</Label>
              <Input
                value={level2}
                onChange={(e) => setLevel2(e.target.value)}
                placeholder="예: 커닝"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">수준 3 (선택)</Label>
              <Input
                value={level3}
                onChange={(e) => setLevel3(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">수준 4 (선택)</Label>
              <Input
                value={level4}
                onChange={(e) => setLevel4(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {([0, 1, 2, 3] as const).map((i) => (
              <div className="space-y-1" key={`ref-sb-${i}`}>
                <Label className="text-xs">
                  정렬 기준 {i + 1} {i === 0 ? '(선택)' : ''}
                </Label>
                <Input
                  value={sortBy[i]}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSortBy((prev) => {
                      const next: [string, string, string, string] = [...prev];
                      next[i] = val;
                      return next;
                    });
                  }}
                  placeholder={i === 0 ? '예: 한글 발음/정렬 키' : undefined}
                />
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <Label className="text-xs">페이지 번호 문자 스타일 (선택)</Label>
            <Select
              value={numberStyleOverride}
              items={characterStyleItems}
              onValueChange={(v) => setNumberStyleOverride(v ?? NONE_STYLE_VALUE)}
            >
              <SelectTrigger>
                <SelectValue placeholder="기본 문자 스타일" />
              </SelectTrigger>
              <SelectContent>
                {characterStyleItems.map((it) => (
                  <SelectItem key={it.value} value={it.value}>
                    {it.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {addAllNotice !== null && (
            <div className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
              {addAllNotice}
            </div>
          )}

          <div className="space-y-1">
            <Label className="text-xs">페이지 범위 유형</Label>
            <Select
              value={pageRangeType}
              items={PAGE_RANGE_OPTIONS}
              onValueChange={(v) => setPageRangeType(v as IndexPageRangeType)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_RANGE_OPTIONS.map((opt) => (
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
                  <SelectTrigger>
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
              <UnitInput
                value={pageRangeCount}
                onChange={(e) => setPageRangeCount(Number(e.target.value))}
                step={1}
                min={1}
                showStepButtons2
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={level1.trim().length === 0}
            onClick={handleProperName}
            title="성 뒤집기 정렬"
          >
            고유명사
          </Button>
          <Button variant="outline" size="sm" disabled={level1.trim().length === 0} onClick={handleAddAll}>
            전체 추가
          </Button>
          <Button size="sm" disabled={!canSubmit} onClick={handleSubmit}>
            추가
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
