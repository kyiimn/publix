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
import type { DocumentData, IndexCrossRefType, IndexTopicData, IndexTopicCrossRef } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';

export type IndexTopicDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  topic?: IndexTopicData;
  pageData?: DocumentData;
};

const CROSS_REF_TYPES: readonly { value: IndexCrossRefType; label: string }[] = [
  { value: 'see', label: '참고 (See)' },
  { value: 'seeAlso', label: '함께 보기 (See also)' },
  { value: 'seeHerein', label: '이 항목 참고 (See herein)' },
  { value: 'seeAlsoHerein', label: '이 항목 함께 보기 (See also herein)' },
  { value: 'seeAlsoAuto', label: 'See [also] (자동)' },
  { value: 'custom', label: '사용자 정의' },
];

type CrossRefDraft = {
  rowId: string;
  type: IndexCrossRefType;
  targetTopicId: string;
  label: string;
};

export const IndexTopicDialog: React.FC<IndexTopicDialogProps> = ({
  open,
  onOpenChange,
  topic,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const [levels, setLevels] = React.useState<string[]>(['', '', '', '']);
  const [sortBy, setSortBy] = React.useState<string[]>(['', '', '', '']);
  const [crossRefs, setCrossRefs] = React.useState<CrossRefDraft[]>([]);

  const otherTopics = React.useMemo(
    () => (pageData?.indexTopics ?? []).filter((t) => t.id !== topic?.id),
    [pageData?.indexTopics, topic?.id],
  );
  const topicItems = React.useMemo(
    () => otherTopics.map((t) => ({ value: t.id, label: t.levels.filter(Boolean).join(' › ') })),
    [otherTopics],
  );

  React.useEffect(() => {
    if (!open || !topic) return;
    setLevels([0, 1, 2, 3].map((i) => topic.levels[i] ?? ''));
    setSortBy([0, 1, 2, 3].map((i) => topic.sortBy?.[i] ?? ''));
    setCrossRefs(
      (topic.crossRefs ?? []).map((cr, idx) => ({
        rowId: `cr-${idx}-${cr.targetTopicId}`,
        type: cr.type,
        targetTopicId: cr.targetTopicId,
        label: cr.label ?? '',
      })),
    );
  }, [open, topic]);

  const handleSave = (): void => {
    if (!topic) return;
    const l1 = levels[0]?.trim() ?? '';
    if (l1.length === 0) return;
    const cleanLevels: [string, string?, string?, string?] = [l1];
    if ((levels[1]?.trim() ?? '').length > 0) cleanLevels.push(levels[1]!.trim());
    if ((levels[2]?.trim() ?? '').length > 0) cleanLevels.push(levels[2]!.trim());
    if ((levels[3]?.trim() ?? '').length > 0) cleanLevels.push(levels[3]!.trim());

    const s1 = sortBy[0]?.trim() ?? '';
    const s2 = sortBy[1]?.trim() ?? '';
    const s3 = sortBy[2]?.trim() ?? '';
    const s4 = sortBy[3]?.trim() ?? '';
    const sortByTuple: [string?, string?, string?, string?] = [s1 || undefined, s2 || undefined, s3 || undefined, s4 || undefined];
    const hasSort = sortByTuple.some((s) => s !== undefined);

    const resolvedCrossRefs: IndexTopicCrossRef[] = crossRefs
      .filter((cr) => cr.targetTopicId.length > 0)
      .map((cr) => ({
        type: cr.type,
        targetTopicId: cr.targetTopicId,
        ...(cr.type === 'custom' && cr.label.trim().length > 0 && { label: cr.label.trim() }),
      }));

    const { sortBy: _omitSort, crossRefs: _omitCrossRefs, ...topicBase } = topic;
    const next: IndexTopicData = {
      ...topicBase,
      levels: cleanLevels,
      ...(hasSort && { sortBy: sortByTuple }),
      ...(resolvedCrossRefs.length > 0 && { crossRefs: resolvedCrossRefs }),
    };
    editManager?.upsertIndexTopic(next);
    onOpenChange(false);
  };

  const addCrossRef = (): void =>
    setCrossRefs((prev) => [
      ...prev,
      { rowId: `cr-${crypto.randomUUID()}`, type: 'see', targetTopicId: '', label: '' },
    ]);

  const updateCrossRef = (idx: number, patch: Partial<CrossRefDraft>): void =>
    setCrossRefs((prev) => prev.map((cr, i) => (i === idx ? { ...cr, ...patch } : cr)));

  const removeCrossRef = (idx: number): void =>
    setCrossRefs((prev) => prev.filter((_, i) => i !== idx));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>색인 항목 편집</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2 text-xs">
          <div className="grid grid-cols-2 gap-3">
            {([0, 1, 2, 3] as const).map((i) => (
              <div className="space-y-1" key={`lv-${i}`}>
                <Label className="text-xs">수준 {i + 1} {i === 0 ? '(필수)' : ''}</Label>
                <Input value={levels[i]} onChange={(e) => setLevels((prev) => prev.map((s, j) => (j === i ? e.target.value : s)))} />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            {([0, 1, 2, 3] as const).map((i) => (
              <div className="space-y-1" key={`sb-${i}`}>
                <Label className="text-xs">정렬 기준 {i + 1}</Label>
                <Input value={sortBy[i]} onChange={(e) => setSortBy((prev) => prev.map((s, j) => (j === i ? e.target.value : s)))} />
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs">상호 참조</Label>
              <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={addCrossRef}>
                추가
              </Button>
            </div>
            {crossRefs.length === 0 ? (
              <div className="rounded border border-dashed px-2 py-1.5 text-muted-foreground">상호 참조 없음</div>
            ) : (
              crossRefs.map((cr, idx) => (
                <div className="flex items-center gap-2" key={cr.rowId}>
                  <Select
                    value={cr.type}
                    items={CROSS_REF_TYPES}
                    onValueChange={(v) => updateCrossRef(idx, { type: v as IndexCrossRefType })}
                  >
                    <SelectTrigger className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CROSS_REF_TYPES.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={cr.targetTopicId}
                    items={topicItems}
                    onValueChange={(v) => updateCrossRef(idx, { targetTopicId: v ?? '' })}
                  >
                    <SelectTrigger className="flex-1">
                      <SelectValue placeholder={topicItems.length === 0 ? '대상 토픽 없음' : '대상 토픽'} />
                    </SelectTrigger>
                    <SelectContent>
                      {topicItems.length === 0 ? (
                        <div className="px-2 py-1.5 text-muted-foreground">선택 가능한 다른 토픽이 없습니다.</div>
                      ) : (
                        topicItems.map((it) => (
                          <SelectItem key={it.value} value={it.value}>
                            {it.label}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                  {cr.type === 'custom' && (
                    <Input
                      className="w-32"
                      placeholder="문구"
                      value={cr.label}
                      onChange={(e) => updateCrossRef(idx, { label: e.target.value })}
                    />
                  )}
                  <Button size="sm" variant="ghost" className="size-6 p-0" onClick={() => removeCrossRef(idx)}>
                    ×
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button size="sm" onClick={handleSave}>
            저장
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
