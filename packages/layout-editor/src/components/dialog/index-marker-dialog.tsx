import * as React from 'react';
import {
  Button,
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
  UnitInput,
} from '@publix/ui';
import type { DocumentData, IndexMarkerData, IndexPageRangeType } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { PAGE_RANGE_OPTIONS } from './index-page-range-options';
import { NONE_STYLE_VALUE, getDocumentStyleItems, toOptionalStyleName } from './index-style-options';

export type IndexMarkerDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  marker?: IndexMarkerData;
  pageData?: DocumentData;
};

export const IndexMarkerDialog: React.FC<IndexMarkerDialogProps> = ({
  open,
  onOpenChange,
  marker,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const [pageRangeType, setPageRangeType] = React.useState<IndexPageRangeType>('currentPage');
  const [pageRangeStyleName, setPageRangeStyleName] = React.useState('');
  const [pageRangeCount, setPageRangeCount] = React.useState(1);
  const [numberStyleOverride, setNumberStyleOverride] = React.useState(NONE_STYLE_VALUE);

  const paragraphItems = React.useMemo(
    () => getDocumentStyleItems(pageData, 'paragraph'),
    [pageData],
  );
  const characterItems = React.useMemo(
    () => getDocumentStyleItems(pageData, 'character', { includeNone: true, noneLabel: '기본 문자 스타일' }),
    [pageData],
  );

  React.useEffect(() => {
    if (!open || !marker) return;
    setPageRangeType(marker.pageRangeType);
    setPageRangeStyleName(marker.pageRangeStyleName ?? paragraphItems[0]?.value ?? '');
    setPageRangeCount(marker.pageRangeCount ?? 1);
    setNumberStyleOverride(marker.numberStyleOverride ?? NONE_STYLE_VALUE);
  }, [open, marker, paragraphItems]);

  const canSubmit =
    marker !== undefined &&
    (pageRangeType !== 'toNextUseOfStyle' || pageRangeStyleName.length > 0);

  const handleSave = (): void => {
    if (!marker || !canSubmit) return;
    const updated: IndexMarkerData = {
      ...marker,
      pageRangeType,
    };
    if (pageRangeType === 'toNextUseOfStyle' && pageRangeStyleName.length > 0) {
      updated.pageRangeStyleName = pageRangeStyleName;
    } else {
      delete updated.pageRangeStyleName;
    }
    if (pageRangeType === 'forNextParagraphs' || pageRangeType === 'forNextPages') {
      updated.pageRangeCount = Math.max(1, Math.round(pageRangeCount) || 1);
    } else {
      delete updated.pageRangeCount;
    }
    const nextNumberStyle = toOptionalStyleName(numberStyleOverride);
    if (nextNumberStyle !== undefined) updated.numberStyleOverride = nextNumberStyle;
    else delete updated.numberStyleOverride;
    editManager?.updateIndexMarker(updated);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>색인 참조 편집</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2 text-xs">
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
              {paragraphItems.length === 0 ? (
                <div className="rounded border border-dashed px-2 py-1.5 text-muted-foreground">
                  문서에 단락 스타일이 없습니다.
                </div>
              ) : (
                <Select
                  value={pageRangeStyleName}
                  items={paragraphItems}
                  onValueChange={(v) => setPageRangeStyleName(v ?? '')}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="단락 스타일 선택" />
                  </SelectTrigger>
                  <SelectContent>
                    {paragraphItems.map((it) => (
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

          <div className="space-y-1">
            <Label className="text-xs">페이지 번호 문자 스타일 (선택)</Label>
            <Select
              value={numberStyleOverride}
              items={characterItems}
              onValueChange={(v) => setNumberStyleOverride(v ?? NONE_STYLE_VALUE)}
            >
              <SelectTrigger>
                <SelectValue placeholder="기본 문자 스타일" />
              </SelectTrigger>
              <SelectContent>
                {characterItems.map((it) => (
                  <SelectItem key={it.value} value={it.value}>
                    {it.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button size="sm" disabled={!canSubmit} onClick={handleSave}>
            저장
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
