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
import {
  DEFAULT_ENDNOTE_OPTIONS,
  NORMAL_TAB_CHAR,
  type DocumentData,
  type EndnoteOptions,
  type EndnoteRestartEvery,
  type NoteNumberingStyle,
  type NotePrefixSuffixScope,
  type NoteReferencePosition,
} from 'layout-element/react';
import { inlineToPlain } from 'layout-element';
import { useEditManagerContext } from '../../contexts';

export type EndnoteOptionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
  /** 미주 목록 항목 클릭 콜백 — 호스트가 미주 본문 편집 다이얼로그(noteKind 'endnote')를 연다 */
  onEditEndnote?: (endnoteId: string) => void;
};

type EndnoteScope = EndnoteOptions['scope'];

const NUMBERING_STYLES: readonly { value: NoteNumberingStyle; label: string }[] = [
  { value: 'arabic', label: '1, 2, 3, ...' },
  { value: 'upperRoman', label: 'I, II, III, ...' },
  { value: 'lowerRoman', label: 'i, ii, iii, ...' },
  { value: 'upperAlpha', label: 'A, B, C, ...' },
  { value: 'lowerAlpha', label: 'a, b, c, ...' },
  { value: 'koreanHangul', label: '가, 나, 다, ...' },
  { value: 'symbols', label: '*, †, ‡, §, ¶, #' },
];

const RESTART_OPTIONS: readonly { value: EndnoteRestartEvery; label: string }[] = [
  { value: 'continuous', label: '문서 전체 연속' },
  { value: 'story', label: '스토리마다' },
];

const SCOPE_OPTIONS: readonly { value: EndnoteScope; label: string }[] = [
  { value: 'document', label: '문서 끝(단일 미주 프레임)' },
  { value: 'story', label: '각 스토리 끝' },
];

const REF_POSITIONS: readonly { value: NoteReferencePosition; label: string }[] = [
  { value: 'superscript', label: '위첨자' },
  { value: 'subscript', label: '아래첨자' },
  { value: 'normal', label: '일반' },
];

const PREFIX_SUFFIX_SCOPES: readonly { value: NotePrefixSuffixScope; label: string }[] = [
  { value: 'none', label: '표시 안 함' },
  { value: 'reference', label: '미주 참조만' },
  { value: 'text', label: '미주 본문만' },
  { value: 'both', label: '모두(참조 + 본문)' },
];

const encodeSep = (s: string): string => s.replace(/\t/g, '\\t').replaceAll(NORMAL_TAB_CHAR, '\\t');
const decodeSep = (s: string): string => s.replace(/\\t/g, NORMAL_TAB_CHAR);

export const EndnoteOptionsDialog: React.FC<EndnoteOptionsDialogProps> = ({
  open,
  onOpenChange,
  pageData,
  onEditEndnote,
}) => {
  const editManager = useEditManagerContext();
  const cur = pageData?.endnoteOptions ?? DEFAULT_ENDNOTE_OPTIONS;
  // 미주 번호 단일 소스 — 엔진 참조 번호만 표기한다. 엔진 미산출 항목(컨텍스트 부재·무해 토큰)은
  // 행 인덱스 등 임의 번호를 표기하지 않는다 (pdf-gen·본문 참조와의 일관성 — 독자 계산 금지).
  const noteNumbers = editManager?.getNoteReferenceNumbers();
  // 행 순서도 번호(엔진 발생)순이다 — 무번호 항목은 번호 부여 행들 뒤에 레지스트리 순으로 붙는다.
  const numberRowIndex = new Map(
    (noteNumbers?.orderedEndnoteIds ?? []).map((id, idx) => [id, idx] as const),
  );
  const endnotesInNumberOrder = [...(pageData?.endnotes ?? [])].sort(
    (a, b) => (numberRowIndex.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (numberRowIndex.get(b.id) ?? Number.MAX_SAFE_INTEGER),
  );

  const [title, setTitle] = React.useState(cur.title);
  const [numberingStyle, setNumberingStyle] = React.useState<NoteNumberingStyle>(cur.numberingStyle);
  const [startAtStr, setStartAtStr] = React.useState(String(cur.startAt));
  const [restartEvery, setRestartEvery] = React.useState<EndnoteRestartEvery>(cur.restartEvery);
  const [scope, setScope] = React.useState<EndnoteScope>(cur.scope);
  const [referencePosition, setReferencePosition] = React.useState<NoteReferencePosition>(
    cur.referencePosition,
  );
  const [prefix, setPrefix] = React.useState(cur.prefix ?? '');
  const [suffix, setSuffix] = React.useState(cur.suffix ?? '');
  const [showPrefixSuffixIn, setShowPrefixSuffixIn] = React.useState<NotePrefixSuffixScope>(
    cur.showPrefixSuffixIn ?? 'both',
  );
  const [separator, setSeparator] = React.useState(encodeSep(cur.separator));

  React.useEffect(() => {
    if (!open) return;
    const latest = pageData?.endnoteOptions ?? DEFAULT_ENDNOTE_OPTIONS;
    setTitle(latest.title);
    setNumberingStyle(latest.numberingStyle);
    setStartAtStr(String(latest.startAt));
    setRestartEvery(latest.restartEvery);
    setScope(latest.scope);
    setReferencePosition(latest.referencePosition);
    setPrefix(latest.prefix ?? '');
    setSuffix(latest.suffix ?? '');
    setShowPrefixSuffixIn(latest.showPrefixSuffixIn ?? 'both');
    setSeparator(encodeSep(latest.separator));
  }, [open, pageData?.endnoteOptions]);

  const handleSave = (): void => {
    const startAt = Math.max(1, Number.parseInt(startAtStr, 10) || 1);
    const patch: Partial<EndnoteOptions> = {
      title: title.trim() || '미주',
      numberingStyle,
      startAt,
      restartEvery,
      scope,
      referencePosition,
      prefix,
      suffix,
      showPrefixSuffixIn,
      separator: decodeSep(separator),
    };
    editManager?.updateEndnoteOptions(patch);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>문서 미주 옵션</DialogTitle>
        </DialogHeader>

        {onEditEndnote !== undefined && (pageData?.endnotes ?? []).length > 0 && (
          <div className="space-y-1 pt-1">
            <Label className="text-xs">미주 목록</Label>
            {endnotesInNumberOrder.map((endnote) => (
              <button
                key={endnote.id}
                type="button"
                onClick={() => onEditEndnote(endnote.id)}
                className="flex w-full items-baseline gap-2 rounded px-2 py-1 text-left text-xs hover:bg-muted"
              >
                <span className="text-muted-foreground">
                  {noteNumbers?.endnotes.get(endnote.id)?.referenceText ?? '—'}
                </span>
                <span className="truncate">{inlineToPlain(endnote.content).text}</span>
              </button>
            ))}
          </div>
        )}

        <div className="space-y-3 py-2 text-xs">
          <div className="space-y-1">
            <Label className="text-xs">미주 제목</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="h-8 text-xs"
            />
          </div>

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

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">번호 다시 매기기</Label>
              <Select
                value={restartEvery}
                items={RESTART_OPTIONS}
                onValueChange={(v) => setRestartEvery(v as EndnoteRestartEvery)}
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
              <Label className="text-xs">미주 범위</Label>
              <Select
                value={scope}
                items={SCOPE_OPTIONS}
                onValueChange={(v) => setScope(v as EndnoteScope)}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCOPE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">참조 위치</Label>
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
                placeholder="예: ["
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">접미사</Label>
              <Input
                value={suffix}
                onChange={(e) => setSuffix(e.target.value)}
                placeholder="예: ]"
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
