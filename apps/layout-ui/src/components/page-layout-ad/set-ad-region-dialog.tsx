import * as React from 'react';
import type { AdLayoutResponse, AdRegionResponse } from '@paper-gen/dto';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type AdInfoOption = {
  uid: string;
  name: string;
  height: number;
  width: number;
};

type SetAdRegionDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: AdLayoutResponse | null;
  adRegions: AdRegionResponse[];
  adInfos: AdInfoOption[];
  submitting: boolean;
  /**
   * 광고지역 UID 목록 — 이미 설정된 항목(uid !== "")을 수정할 때 전달.
   * 전달되지 않거나 빈 배열이면 생성 모드로 동작(기존 동작).
   * 전달되면 수정 모드: 체크박스 초기값으로 사용되며,
   * 빈 배열로 제출해도(모든 광고지역 해제) 동작합니다.
   */
  initialSelectedRegionUids?: string[];
  onSubmit: (adRegionUids: string[]) => Promise<void>;
};

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

/**
 * 광고지역 설정 다이얼로그.
 *
 * - 생성 모드(`initialSelectedRegionUids` 미전달): uid="" 항목에서 새로 광고지역 설정.
 * - 수정 모드(`initialSelectedRegionUids` 전달): 이미 설정된 항목의 광고지역을 변경.
 *   체크 해제된 기존 광고지역은 PageLayoutAd + 지면파일이 삭제되고,
 *   새로 체크된 광고지역은 PageLayoutAd + 지면파일이 생성됩니다.
 *
 * @param open - 다이얼로그 열림 상태
 * @param onOpenChange - 다이얼로그 열림 상태 변경 핸들러
 * @param item - 광고지역을 설정할 지면 항목 (null이면 다이얼로그가 열리지 않음)
 * @param adRegions - 선택 가능한 광고지역 목록
 * @param adInfos - 광고규격 목록 (표시용)
 * @param submitting - 제출 중 여부
 * @param initialSelectedRegionUids - 수정 모드에서 현재 설정된 광고지역 UID 목록
 * @param onSubmit - 선택된 광고지역 UID 목록을 전달하는 콜백
 */
function SetAdRegionDialog({
  open,
  onOpenChange,
  item,
  adRegions,
  adInfos,
  submitting,
  initialSelectedRegionUids,
  onSubmit,
}: SetAdRegionDialogProps): React.ReactElement {
  const [selectedRegionUids, setSelectedRegionUids] = React.useState<Set<string>>(new Set());

  const isUpdateMode = initialSelectedRegionUids !== undefined;

  React.useEffect(() => {
    if (open) {
      setSelectedRegionUids(new Set(initialSelectedRegionUids ?? []));
    }
  }, [open, initialSelectedRegionUids]);

  if (!item) return <></>;

  const handleToggle = (uid: string): void => {
    setSelectedRegionUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) {
        next.delete(uid);
      } else {
        next.add(uid);
      }
      return next;
    });
  };

  const handleSubmit = (): void => {
    if (!isUpdateMode && selectedRegionUids.size === 0) return;
    void onSubmit(Array.from(selectedRegionUids));
  };

  const adInfoName = item.adInfoUid
    ? adInfos.find((ai) => ai.uid === item.adInfoUid)?.name ?? '-'
    : '-';
  const adInfo = item.adInfoUid ? adInfos.find((ai) => ai.uid === item.adInfoUid) : null;

  const submitDisabled = !isUpdateMode && selectedRegionUids.size === 0;
  const submitLabel = submitting
    ? '설정 중...'
    : isUpdateMode
      ? `광고지역 수정 (${selectedRegionUids.size})`
      : `광고지역 설정 (${selectedRegionUids.size})`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>광고지역 설정</DialogTitle>
          <DialogDescription>
            {isUpdateMode
              ? '이 지면의 광고지역을 수정합니다. 체크 해제된 광고지역은 삭제됩니다.'
              : '이 지면에 광고지역을 설정하세요.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 지면 정보 */}
          <div className="rounded-md border bg-muted/30 p-3 space-y-3">
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">판</Label>
                <Input value={item.editionName} disabled className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">면</Label>
                <Input value={String(item.page)} disabled className="h-8 text-sm font-mono" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">섹션</Label>
                <Input value={`${item.sectionName}${item.sectionPage}`} disabled className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">지역</Label>
                <Input value={item.regionName} disabled className="h-8 text-sm" />
              </div>
            </div>

            <div className="border-t pt-2 space-y-1">
              <Label className="text-xs text-muted-foreground">광고규격</Label>
              <Input
                value={adInfo ? `${adInfo.name} (${adInfo.height}×${adInfo.width}mm)` : adInfoName}
                disabled
                className="h-8 text-sm"
              />
            </div>
          </div>

          {/* 광고지역 멀티 선택 */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">
              광고지역 {!isUpdateMode && <span className="text-destructive">*</span>}
            </Label>
            {adRegions.length === 0 ? (
              <p className="text-sm text-muted-foreground">사용 가능한 광고지역이 없습니다.</p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto rounded-md border p-2">
                {adRegions.map((ar) => (
                  <label
                    key={ar.uid}
                    className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50 cursor-pointer"
                  >
                    <Checkbox
                      checked={selectedRegionUids.has(ar.uid)}
                      onCheckedChange={(): void => handleToggle(ar.uid)}
                    />
                    <span className="text-sm">{ar.name}</span>
                    {ar.code && (
                      <span className="text-xs text-muted-foreground">({ar.code})</span>
                    )}
                  </label>
                ))}
              </div>
            )}
            {isUpdateMode && (
              <p className="text-xs text-muted-foreground">
                체크 해제된 광고지역의 지면은 삭제됩니다.
              </p>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={(): void => onOpenChange(false)} disabled={submitting}>
            취소
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={submitDisabled || submitting}
          >
            {submitLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { SetAdRegionDialog };