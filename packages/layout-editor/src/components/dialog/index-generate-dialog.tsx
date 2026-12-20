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
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@publix/ui';
import type { DocumentData, IndexGenerateOptions } from 'layout-element/react';
import { useBookContext, useEditManagerContext } from '../../contexts';
import { runBookScopedEdit } from '../../lib/book-io';
import {
  NONE_STYLE_VALUE,
  getDocumentStyleItems,
  toOptionalStyleName,
  type IndexStyleItem,
} from './index-style-options';
import { resolvePlacedTargetFrameId } from './resolve-placed-target-frame';

type IndexFormat = IndexGenerateOptions['format'];

export type IndexGenerateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

const FORMAT_OPTIONS: readonly { value: IndexFormat; label: string }[] = [
  { value: 'nested', label: '들여쓰기' },
  { value: 'run-in', label: '이어쓰기' },
];

const NONE = NONE_STYLE_VALUE;

type StyleItems = readonly IndexStyleItem[];

const toStyleName = toOptionalStyleName;

export const IndexGenerateDialog: React.FC<IndexGenerateDialogProps> = ({
  open,
  onOpenChange,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const bookCtx = useBookContext();
  const bookOpen = bookCtx !== null;
  const [busy, setBusy] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const prevOpts = pageData?.indexOptions;

  const paragraphItems = React.useMemo(
    () => getDocumentStyleItems(pageData, 'paragraph', { includeNone: true }),
    [pageData],
  );
  const characterItems = React.useMemo(
    () => getDocumentStyleItems(pageData, 'character', { includeNone: true }),
    [pageData],
  );

  const [title, setTitle] = React.useState(prevOpts?.title ?? '색인');
  const [format, setFormat] = React.useState<IndexFormat>(prevOpts?.format ?? 'nested');
  const [titleStyleName, setTitleStyleName] = React.useState(prevOpts?.titleStyleName ?? NONE);
  const [levelStyles, setLevelStyles] = React.useState<string[]>(
    prevOpts?.levelStyleNames?.map((s) => s ?? NONE) ?? [NONE, NONE, NONE, NONE],
  );
  const [sectionHeadingStyleName, setSectionHeadingStyleName] = React.useState(
    prevOpts?.sectionHeadingStyleName ?? NONE,
  );
  const [pageNumberStyleName, setPageNumberStyleName] = React.useState(
    prevOpts?.pageNumberStyleName ?? NONE,
  );
  const [crossRefStyleName, setCrossRefStyleName] = React.useState(
    prevOpts?.crossRefStyleName ?? NONE,
  );
  const [crossRefTopicStyleName, setCrossRefTopicStyleName] = React.useState(
    prevOpts?.crossRefTopicStyleName ?? NONE,
  );
  const [includeSections, setIncludeSections] = React.useState(
    prevOpts?.includeSectionHeadings ?? true,
  );
  const [includeEmptySections, setIncludeEmptySections] = React.useState(
    prevOpts?.includeEmptySections ?? false,
  );
  const [replaceExisting, setReplaceExisting] = React.useState(prevOpts?.replaceExisting ?? true);
  const [includeHiddenEntries, setIncludeHiddenEntries] = React.useState(
    prevOpts?.includeHiddenEntries ?? false,
  );
  const [includeBookDocuments, setIncludeBookDocuments] = React.useState(
    prevOpts?.includeBookDocuments ?? false,
  );

  React.useEffect(() => {
    if (!open) return;
    const latest = pageData?.indexOptions;
    setTitle(latest?.title ?? '색인');
    setFormat(latest?.format ?? 'nested');
    setTitleStyleName(latest?.titleStyleName ?? NONE);
    setLevelStyles(latest?.levelStyleNames?.map((s) => s ?? NONE) ?? [NONE, NONE, NONE, NONE]);
    setSectionHeadingStyleName(latest?.sectionHeadingStyleName ?? NONE);
    setPageNumberStyleName(latest?.pageNumberStyleName ?? NONE);
    setCrossRefStyleName(latest?.crossRefStyleName ?? NONE);
    setCrossRefTopicStyleName(latest?.crossRefTopicStyleName ?? NONE);
    setIncludeSections(latest?.includeSectionHeadings ?? true);
    setIncludeEmptySections(latest?.includeEmptySections ?? false);
    setReplaceExisting(latest?.replaceExisting ?? true);
    setIncludeHiddenEntries(latest?.includeHiddenEntries ?? false);
    setIncludeBookDocuments(latest?.includeBookDocuments ?? false);
  }, [open, pageData?.indexOptions]);

  const handleGenerate = async (): Promise<void> => {
    const latest = pageData?.indexOptions;
    const rawLevelStyles: [string?, string?, string?, string?] = [
      toStyleName(levelStyles[0] ?? NONE),
      toStyleName(levelStyles[1] ?? NONE),
      toStyleName(levelStyles[2] ?? NONE),
      toStyleName(levelStyles[3] ?? NONE),
    ];
    const hasLevelStyle = rawLevelStyles.some((s) => s !== undefined);
    const nextTitleStyle = toStyleName(titleStyleName);
    const nextSectionStyle = toStyleName(sectionHeadingStyleName);
    const nextPageNumStyle = toStyleName(pageNumberStyleName);
    const nextCrossRefStyle = toStyleName(crossRefStyleName);
    const nextCrossRefTopicStyle = toStyleName(crossRefTopicStyleName);

    const nextOptions: IndexGenerateOptions = {
      ...(latest?.separators !== undefined && { separators: latest.separators }),
      title: title.trim() || '색인',
      format,
      includeSectionHeadings: includeSections,
      ...(includeEmptySections && { includeEmptySections: true }),
      ...(!replaceExisting && { replaceExisting: false }),
      ...(includeHiddenEntries && { includeHiddenEntries: true }),
      ...(includeBookDocuments && bookOpen && { includeBookDocuments: true }),
      ...(nextTitleStyle !== undefined && { titleStyleName: nextTitleStyle }),
      ...(hasLevelStyle && { levelStyleNames: rawLevelStyles }),
      ...(nextSectionStyle !== undefined && { sectionHeadingStyleName: nextSectionStyle }),
      ...(nextPageNumStyle !== undefined && { pageNumberStyleName: nextPageNumStyle }),
      ...(nextCrossRefStyle !== undefined && { crossRefStyleName: nextCrossRefStyle }),
      ...(nextCrossRefTopicStyle !== undefined && { crossRefTopicStyleName: nextCrossRefTopicStyle }),
    };
    const target = resolvePlacedTargetFrameId(pageData, editManager?.focusedTextFrame?.id);
    const book = bookCtx?.book ?? null;
    const adapter = bookCtx?.adapter ?? null;
    const activeDocumentId = bookCtx?.activeDocumentId ?? null;
    if (
      nextOptions.includeBookDocuments === true &&
      bookOpen &&
      book !== null &&
      adapter !== null &&
      activeDocumentId !== null &&
      editManager !== null &&
      editManager !== undefined &&
      pageData !== undefined
    ) {
      setBusy(true);
      setErrorMessage(null);
      try {
        const { failedIds } = await runBookScopedEdit(
          book,
          { adapter, activeDocumentId, notifyChanged: bookCtx.notifyChanged },
          pageData,
          ({ docsById, onOtherDocumentsChanged }) => {
            editManager.generateIndex(nextOptions, target, {
              placement: 'auto',
              bookScope: {
                book,
                docsById,
                documentId: activeDocumentId,
                onOtherDocumentsChanged,
              },
            });
          },
        );
        if (failedIds.length > 0) {
          setErrorMessage(
            `현재 문서는 갱신되었으나 다른 북 문서 ${failedIds.length}건을 저장하지 못했습니다.`,
          );
          return;
        }
        onOpenChange(false);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : '색인 생성 중 오류가 발생했습니다.');
      } finally {
        setBusy(false);
      }
      return;
    }
    editManager?.generateIndex(nextOptions, target, {
      placement: target !== undefined ? 'auto' : 'place-gun',
    });
    onOpenChange(false);
  };

  const styleSelect = (
    value: string,
    onChange: (v: string) => void,
    items: StyleItems,
  ): React.ReactNode => (
    <Select value={value} items={items} onValueChange={(v) => onChange(v ?? NONE)}>
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((it) => (
          <SelectItem key={it.value} value={it.value}>
            {it.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const setLevel = (i: number, v: string): void =>
    setLevelStyles((prev) => prev.map((s, idx) => (idx === i ? v : s)));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>색인 생성</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="space-y-1">
            <Label className="text-xs">색인 제목</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">표시 형식</Label>
              <Select value={format} items={FORMAT_OPTIONS} onValueChange={(v) => setFormat(v as IndexFormat)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FORMAT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">제목 스타일</Label>
              {styleSelect(titleStyleName, setTitleStyleName, paragraphItems)}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {([0, 1, 2, 3] as const).map((i) => (
              <div className="space-y-1" key={i}>
                <Label className="text-xs">단계 {i + 1} 스타일</Label>
                {styleSelect(levelStyles[i] ?? NONE, (v) => setLevel(i, v), paragraphItems)}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">섹션 헤딩 스타일</Label>
              {styleSelect(sectionHeadingStyleName, setSectionHeadingStyleName, paragraphItems)}
            </div>
            <div className="space-y-1">
              <Label className="text-xs">페이지 번호 문자 스타일</Label>
              {styleSelect(pageNumberStyleName, setPageNumberStyleName, characterItems)}
            </div>
            <div className="space-y-1">
              <Label className="text-xs">상호참조 문자 스타일</Label>
              {styleSelect(crossRefStyleName, setCrossRefStyleName, characterItems)}
            </div>
            <div className="space-y-1">
              <Label className="text-xs">상호참조 대상 문자 스타일</Label>
              {styleSelect(crossRefTopicStyleName, setCrossRefTopicStyleName, characterItems)}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="idx-sec-headings"
              checked={includeSections}
              onCheckedChange={(v) => setIncludeSections(v === true)}
            />
            <Label htmlFor="idx-sec-headings" className="text-xs font-normal">
              섹션 머리글 포함 (ㄱ..ㅎ / A..Z)
            </Label>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="idx-empty-sec"
              checked={includeEmptySections}
              onCheckedChange={(v) => setIncludeEmptySections(v === true)}
            />
            <Label htmlFor="idx-empty-sec" className="text-xs font-normal">
              빈 섹션 제목도 포함
            </Label>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="idx-replace"
              checked={replaceExisting}
              onCheckedChange={(v) => setReplaceExisting(v === true)}
            />
            <Label htmlFor="idx-replace" className="text-xs font-normal">
              기존 색인 교체
            </Label>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="idx-hidden"
              checked={includeHiddenEntries}
              onCheckedChange={(v) => setIncludeHiddenEntries(v === true)}
            />
            <Label htmlFor="idx-hidden" className="text-xs font-normal">
              숨김 프레임 항목 포함
            </Label>
          </div>

          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger
                render={
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="idx-book-docs"
                      checked={includeBookDocuments && bookOpen}
                      disabled={!bookOpen}
                      onCheckedChange={(v) => setIncludeBookDocuments(v === true)}
                    />
                    <Label
                      htmlFor="idx-book-docs"
                      className={bookOpen ? 'text-xs font-normal' : 'text-xs font-normal text-muted-foreground'}
                    >
                      북 문서 포함
                    </Label>
                  </div>
                }
              />
              {!bookOpen && (
                <TooltipContent>북이 열려 있을 때만 사용할 수 있습니다.</TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
        </div>

        {errorMessage !== null && (
          <div role="alert" className="py-1 text-xs text-destructive">
            {errorMessage}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void handleGenerate()}>
            색인 생성
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
