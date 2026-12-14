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
  UnitInput,
} from '@publix/ui';
import {
  DEFAULT_FOOTNOTE_OPTIONS,
  type DocumentData,
  type FootnoteOptions,
  type FootnoteRestartEvery,
  type NoteNumberingStyle,
  type NotePrefixSuffixScope,
  type NoteReferencePosition,
} from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';
import { encodeSep, decodeSep } from '../../lib/separator-encoding';
import { NOTE_NUMBERING_STYLES, NOTE_REFERENCE_POSITIONS } from './note-options-constants';

export type FootnoteOptionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

const RESTART_OPTIONS: readonly { value: FootnoteRestartEvery; label: string }[] = [
  { value: 'none', label: '재시작 안 함 (문서 전체 연속)' },
  { value: 'section', label: '섹션마다' },
  { value: 'spread', label: '스프레드마다' },
  { value: 'page', label: '페이지마다' },
];

const PREFIX_SUFFIX_SCOPES: readonly { value: NotePrefixSuffixScope; label: string }[] = [
  { value: 'none', label: '표시 안 함' },
  { value: 'reference', label: '각주 참조만' },
  { value: 'text', label: '각주 본문만' },
  { value: 'both', label: '모두(참조 + 본문)' },
];

const DEFAULT_MAX_AREA_PERCENT = 100;
const MIN_MAX_AREA_PERCENT = 1;
const MAX_MAX_AREA_PERCENT = 100;

export const FootnoteOptionsDialog: React.FC<FootnoteOptionsDialogProps> = ({
  open,
  onOpenChange,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const cur = pageData?.footnoteOptions ?? DEFAULT_FOOTNOTE_OPTIONS;

  const [numberingStyle, setNumberingStyle] = React.useState<NoteNumberingStyle>(cur.numberingStyle);
  const [startAt, setStartAt] = React.useState(cur.startAt);
  const [restartEvery, setRestartEvery] = React.useState<FootnoteRestartEvery>(cur.restartEvery);
  const [prefix, setPrefix] = React.useState(cur.prefix ?? '');
  const [suffix, setSuffix] = React.useState(cur.suffix ?? '');
  const [showPrefixSuffixIn, setShowPrefixSuffixIn] = React.useState<NotePrefixSuffixScope>(
    cur.showPrefixSuffixIn ?? DEFAULT_FOOTNOTE_OPTIONS.showPrefixSuffixIn ?? 'none',
  );
  const [separator, setSeparator] = React.useState(encodeSep(cur.separator));
  const [referencePosition, setReferencePosition] = React.useState<NoteReferencePosition>(
    cur.referencePosition,
  );
  const [minGap, setMinGap] = React.useState(cur.minGapBeforeFirstFootnoteMm);
  const [betweenGap, setBetweenGap] = React.useState(cur.spaceBetweenFootnotesMm);
  const [ruleEnabled, setRuleEnabled] = React.useState(cur.ruleAbove.enabled);
  const [allowSplit, setAllowSplit] = React.useState(cur.allowSplitFootnotes);
  const [spanCols, setSpanCols] = React.useState(cur.spanFootnotesAcrossColumns);
  const [placeAtBottom, setPlaceAtBottom] = React.useState(cur.placeEndOfStoryAtBottom);
  const [hangingIndent, setHangingIndent] = React.useState(cur.hangingIndent ?? false);
  const [maxAreaPercent, setMaxAreaPercent] = React.useState(cur.maxAreaPercent ?? DEFAULT_MAX_AREA_PERCENT);

  React.useEffect(() => {
    if (!open) return;
    const latest = pageData?.footnoteOptions ?? DEFAULT_FOOTNOTE_OPTIONS;
    setNumberingStyle(latest.numberingStyle);
    setStartAt(latest.startAt);
    setRestartEvery(latest.restartEvery);
    setPrefix(latest.prefix ?? '');
    setSuffix(latest.suffix ?? '');
    setShowPrefixSuffixIn(latest.showPrefixSuffixIn ?? DEFAULT_FOOTNOTE_OPTIONS.showPrefixSuffixIn ?? 'none');
    setSeparator(encodeSep(latest.separator));
    setReferencePosition(latest.referencePosition);
    setMinGap(latest.minGapBeforeFirstFootnoteMm);
    setBetweenGap(latest.spaceBetweenFootnotesMm);
    setRuleEnabled(latest.ruleAbove.enabled);
    setAllowSplit(latest.allowSplitFootnotes);
    setSpanCols(latest.spanFootnotesAcrossColumns);
    setPlaceAtBottom(latest.placeEndOfStoryAtBottom);
    setHangingIndent(latest.hangingIndent ?? false);
    setMaxAreaPercent(latest.maxAreaPercent ?? DEFAULT_MAX_AREA_PERCENT);
  }, [open, pageData?.footnoteOptions]);

  const handleSave = (): void => {
    const latest = pageData?.footnoteOptions ?? DEFAULT_FOOTNOTE_OPTIONS;
    const startAtValue = Math.max(1, Math.round(startAt) || 1);
    const minGapBeforeFirstMm = Math.max(0, minGap);
    const gapBetweenMm = Math.max(0, betweenGap);
    const normalizedMaxArea = Number.isFinite(maxAreaPercent)
      ? Math.round(maxAreaPercent)
      : DEFAULT_MAX_AREA_PERCENT;
    const maxAreaPct = Math.min(
      MAX_MAX_AREA_PERCENT,
      Math.max(MIN_MAX_AREA_PERCENT, normalizedMaxArea),
    );
    const patch: Partial<FootnoteOptions> = {
      numberingStyle,
      startAt: startAtValue,
      restartEvery,
      prefix,
      suffix,
      showPrefixSuffixIn,
      separator: decodeSep(separator),
      referencePosition,
      minGapBeforeFirstFootnoteMm: minGapBeforeFirstMm,
      spaceBetweenFootnotesMm: gapBetweenMm,
      ruleAbove: { ...latest.ruleAbove, enabled: ruleEnabled },
      allowSplitFootnotes: allowSplit,
      spanFootnotesAcrossColumns: spanCols,
      placeEndOfStoryAtBottom: placeAtBottom,
      hangingIndent,
      maxAreaPercent: maxAreaPct,
    };
    editManager?.updateFootnoteOptions(patch);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>문서 각주 옵션</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">번호 스타일</Label>
              <Select
                value={numberingStyle}
                items={NOTE_NUMBERING_STYLES}
                onValueChange={(v) => setNumberingStyle(v as NoteNumberingStyle)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NOTE_NUMBERING_STYLES.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">시작 번호</Label>
              <UnitInput
                value={startAt}
                onChange={(e) => setStartAt(Number(e.target.value))}
                step={1}
                min={1}
                showStepButtons2
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">번호 다시 매기기</Label>
              <Select
                value={restartEvery}
                items={RESTART_OPTIONS}
                onValueChange={(v) => setRestartEvery(v as FootnoteRestartEvery)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RESTART_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">본문 참조 위치</Label>
              <Select
                value={referencePosition}
                items={NOTE_REFERENCE_POSITIONS}
                onValueChange={(v) => setReferencePosition(v as NoteReferencePosition)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NOTE_REFERENCE_POSITIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">접두사</Label>
              <Input
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="예: ("
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">접미사</Label>
              <Input
                value={suffix}
                onChange={(e) => setSuffix(e.target.value)}
                placeholder="예: )"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">표시 위치</Label>
              <Select
                value={showPrefixSuffixIn}
                items={PREFIX_SUFFIX_SCOPES}
                onValueChange={(v) => setShowPrefixSuffixIn(v as NotePrefixSuffixScope)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PREFIX_SUFFIX_SCOPES.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">구분자</Label>
              <Input
                value={separator}
                onChange={(e) => setSeparator(e.target.value)}
                placeholder="\\t"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">첫 각주 앞 최소 간격</Label>
              <UnitInput
                value={minGap}
                onChange={(e) => setMinGap(Number(e.target.value))}
                unit="mm"
                step={0.5}
                min={0}
                showStepButtons2
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">각주 사이 간격</Label>
              <UnitInput
                value={betweenGap}
                onChange={(e) => setBetweenGap(Number(e.target.value))}
                unit="mm"
                step={0.5}
                min={0}
                showStepButtons2
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="fn-max-area-percent" className="text-xs">최대 각주 영역 비율 (100%=제한 없음)</Label>
              <UnitInput
                id="fn-max-area-percent"
                value={maxAreaPercent}
                onChange={(e) => setMaxAreaPercent(Number(e.target.value))}
                unit="%"
                step={5}
                min={MIN_MAX_AREA_PERCENT}
                max={MAX_MAX_AREA_PERCENT}
                showStepButtons2
              />
            </div>
          </div>

          <div className="space-y-2 border-t pt-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id="fn-rule-enabled"
                checked={ruleEnabled}
                onCheckedChange={(v) => setRuleEnabled(v === true)}
              />
              <Label htmlFor="fn-rule-enabled" className="text-xs font-normal">
                각주 위 구분선 표시
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="fn-allow-split"
                checked={allowSplit}
                onCheckedChange={(v) => setAllowSplit(v === true)}
              />
              <Label htmlFor="fn-allow-split" className="text-xs font-normal">
                긴 각주를 다음 컬럼/프레임으로 분할 허용
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="fn-span-cols"
                checked={spanCols}
                onCheckedChange={(v) => setSpanCols(v === true)}
              />
              <Label htmlFor="fn-span-cols" className="text-xs font-normal">
                다단 프레임 하단 전체에 각주 걸침(Span across columns)
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="fn-place-bottom"
                checked={placeAtBottom}
                onCheckedChange={(v) => setPlaceAtBottom(v === true)}
              />
              <Label htmlFor="fn-place-bottom" className="text-xs font-normal">
                스토리 끝 각주를 프레임 하단에 배치
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="fn-hanging-indent"
                checked={hangingIndent}
                onCheckedChange={(v) => setHangingIndent(v === true)}
              />
              <Label htmlFor="fn-hanging-indent" className="text-xs font-normal">
                각주 본문 내어쓰기 — 래핑·개행 라인을 참조 번호 너비만큼 정렬
              </Label>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button size="sm" onClick={handleSave}>
            적용
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
