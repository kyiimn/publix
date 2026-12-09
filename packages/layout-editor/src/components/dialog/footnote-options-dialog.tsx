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
import {
  DEFAULT_FOOTNOTE_OPTIONS,
  NORMAL_TAB_CHAR,
  type DocumentData,
  type FootnoteOptions,
  type FootnoteRestartEvery,
  type NoteNumberingStyle,
  type NotePrefixSuffixScope,
  type NoteReferencePosition,
} from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';

export type FootnoteOptionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

const NUMBERING_STYLES: readonly { value: NoteNumberingStyle; label: string }[] = [
  { value: 'arabic', label: '1, 2, 3, ...' },
  { value: 'upperRoman', label: 'I, II, III, ...' },
  { value: 'lowerRoman', label: 'i, ii, iii, ...' },
  { value: 'upperAlpha', label: 'A, B, C, ...' },
  { value: 'lowerAlpha', label: 'a, b, c, ...' },
  { value: 'koreanHangul', label: '가, 나, 다, ...' },
  { value: 'symbols', label: '*, †, ‡, §, ¶, #' },
];

const RESTART_OPTIONS: readonly { value: FootnoteRestartEvery; label: string }[] = [
  { value: 'none', label: '재시작 안 함 (문서 전체 연속)' },
  { value: 'section', label: '섹션마다' },
  { value: 'spread', label: '스프레드마다' },
  { value: 'page', label: '페이지마다' },
];

const REF_POSITIONS: readonly { value: NoteReferencePosition; label: string }[] = [
  { value: 'superscript', label: '위첨자' },
  { value: 'subscript', label: '아래첨자' },
  { value: 'normal', label: '일반' },
];

const PREFIX_SUFFIX_SCOPES: readonly { value: NotePrefixSuffixScope; label: string }[] = [
  { value: 'none', label: '표시 안 함' },
  { value: 'reference', label: '각주 참조만' },
  { value: 'text', label: '각주 본문만' },
  { value: 'both', label: '모두(참조 + 본문)' },
];

const encodeSep = (s: string): string => s.replace(/\t/g, '\\t').replaceAll(NORMAL_TAB_CHAR, '\\t');
const decodeSep = (s: string): string => s.replace(/\\t/g, NORMAL_TAB_CHAR);

export const FootnoteOptionsDialog: React.FC<FootnoteOptionsDialogProps> = ({
  open,
  onOpenChange,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const cur = pageData?.footnoteOptions ?? DEFAULT_FOOTNOTE_OPTIONS;

  const [numberingStyle, setNumberingStyle] = React.useState<NoteNumberingStyle>(cur.numberingStyle);
  const [startAtStr, setStartAtStr] = React.useState(String(cur.startAt));
  const [restartEvery, setRestartEvery] = React.useState<FootnoteRestartEvery>(cur.restartEvery);
  const [prefix, setPrefix] = React.useState(cur.prefix ?? '');
  const [suffix, setSuffix] = React.useState(cur.suffix ?? '');
  const [showPrefixSuffixIn, setShowPrefixSuffixIn] = React.useState<NotePrefixSuffixScope>(
    cur.showPrefixSuffixIn ?? 'both',
  );
  const [separator, setSeparator] = React.useState(encodeSep(cur.separator));
  const [referencePosition, setReferencePosition] = React.useState<NoteReferencePosition>(
    cur.referencePosition,
  );
  const [minGapStr, setMinGapStr] = React.useState(String(cur.minGapBeforeFirstFootnoteMm));
  const [betweenGapStr, setBetweenGapStr] = React.useState(String(cur.spaceBetweenFootnotesMm));
  const [ruleEnabled, setRuleEnabled] = React.useState(cur.ruleAbove.enabled);
  const [allowSplit, setAllowSplit] = React.useState(cur.allowSplitFootnotes);
  const [spanCols, setSpanCols] = React.useState(cur.spanFootnotesAcrossColumns);
  const [placeAtBottom, setPlaceAtBottom] = React.useState(cur.placeEndOfStoryAtBottom);

  React.useEffect(() => {
    if (!open) return;
    const latest = pageData?.footnoteOptions ?? DEFAULT_FOOTNOTE_OPTIONS;
    setNumberingStyle(latest.numberingStyle);
    setStartAtStr(String(latest.startAt));
    setRestartEvery(latest.restartEvery);
    setPrefix(latest.prefix ?? '');
    setSuffix(latest.suffix ?? '');
    setShowPrefixSuffixIn(latest.showPrefixSuffixIn ?? 'both');
    setSeparator(encodeSep(latest.separator));
    setReferencePosition(latest.referencePosition);
    setMinGapStr(String(latest.minGapBeforeFirstFootnoteMm));
    setBetweenGapStr(String(latest.spaceBetweenFootnotesMm));
    setRuleEnabled(latest.ruleAbove.enabled);
    setAllowSplit(latest.allowSplitFootnotes);
    setSpanCols(latest.spanFootnotesAcrossColumns);
    setPlaceAtBottom(latest.placeEndOfStoryAtBottom);
  }, [open, pageData?.footnoteOptions]);

  const handleSave = (): void => {
    const latest = pageData?.footnoteOptions ?? DEFAULT_FOOTNOTE_OPTIONS;
    const startAt = Math.max(1, Number.parseInt(startAtStr, 10) || 1);
    const minGapBeforeFirstMm = Math.max(0, Number.parseFloat(minGapStr) || 0);
    const gapBetweenMm = Math.max(0, Number.parseFloat(betweenGapStr) || 0);
    const patch: Partial<FootnoteOptions> = {
      numberingStyle,
      startAt,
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
                items={NUMBERING_STYLES}
                onValueChange={(v) => setNumberingStyle(v as NoteNumberingStyle)}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NUMBERING_STYLES.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">시작 번호</Label>
              <Input
                type="number"
                min={1}
                value={startAtStr}
                onChange={(e) => setStartAtStr(e.target.value)}
                className="h-8 text-xs"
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
                <SelectTrigger className="h-8 text-xs">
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
                items={REF_POSITIONS}
                onValueChange={(v) => setReferencePosition(v as NoteReferencePosition)}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REF_POSITIONS.map((opt) => (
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
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">접미사</Label>
              <Input
                value={suffix}
                onChange={(e) => setSuffix(e.target.value)}
                placeholder="예: )"
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">표시 위치</Label>
              <Select
                value={showPrefixSuffixIn}
                items={PREFIX_SUFFIX_SCOPES}
                onValueChange={(v) => setShowPrefixSuffixIn(v as NotePrefixSuffixScope)}
              >
                <SelectTrigger className="h-8 text-xs">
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
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">첫 각주 앞 최소 간격 (mm)</Label>
              <Input
                type="number"
                step="0.5"
                min={0}
                value={minGapStr}
                onChange={(e) => setMinGapStr(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">각주 사이 간격 (mm)</Label>
              <Input
                type="number"
                step="0.5"
                min={0}
                value={betweenGapStr}
                onChange={(e) => setBetweenGapStr(e.target.value)}
                className="h-8 text-xs"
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
