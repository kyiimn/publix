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
 * 광고지역이 설정되지 않은(uid="") 지면 항목을 더블클릭하면 열리며,
 * 해당 지면의 정보를 표시하고 광고지역을 멀티 선택할 수 있다.
 * @param open - 다이얼로그 열림 상태
 * @param onOpenChange - 다이얼로그 열림 상태 변경 핸들러
 * @param item - 광고지역을 설정할 지면 항목 (null이면 다이얼로그가 열리지 않음)
 * @param adRegions - 선택 가능한 광고지역 목록
 * @param adInfos - 광고규격 목록 (표시용)
 * @param submitting - 제출 중 여부
 * @param onSubmit - 선택된 광고지역 UID 목록을 전달하는 콜백
 */
function SetAdRegionDialog({
  open,
  onOpenChange,
  item,
  adRegions,
  adInfos,
  submitting,
  onSubmit,
}: SetAdRegionDialogProps): React.ReactElement {
  const [selectedRegionUids, setSelectedRegionUids] = React.useState<Set<string>>(new Set());

  React.useEffect(() => {
    if (open) {
      setSelectedRegionUids(new Set());
    }
  }, [open]);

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
    if (selectedRegionUids.size === 0) return;
    void onSubmit(Array.from(selectedRegionUids));
  };

  const adInfoName = item.adInfoUid
    ? adInfos.find((ai) => ai.uid === item.adInfoUid)?.name ?? '-'
    : '-';
  const adInfo = item.adInfoUid ? adInfos.find((ai) => ai.uid === item.adInfoUid) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>광고지역 설정</DialogTitle>
          <DialogDescription>
            이 지면에 광고지역을 설정하세요.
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
                <Input value={item.sectionName} disabled className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">섹션면</Label>
                <Input value={String(item.sectionPage)} disabled className="h-8 text-sm font-mono" />
              </div>
              <div className="space-y-1 col-span-2">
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
            <Label className="text-sm font-medium">광고지역 <span className="text-destructive">*</span></Label>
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
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={(): void => onOpenChange(false)} disabled={submitting}>
            취소
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={selectedRegionUids.size === 0 || submitting}
          >
            {submitting ? '설정 중...' : `광고지역 설정 (${selectedRegionUids.size})`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { SetAdRegionDialog };