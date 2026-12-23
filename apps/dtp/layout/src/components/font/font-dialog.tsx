import * as React from 'react';
import { z } from 'zod';
import opentype from 'opentype.js';
import type { FontResponse, TitleResponse } from '@publix/dtp-dto';
import { getApiOrigin } from '@publix/core';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Button,
  Input,
  UnitInput,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@publix/ui';
import { formatFileSize } from './columns';

/** opentype.js v2 nests name entries under platform keys (windows/macintosh/unicode). */
type PlatformNames = Record<string, opentype.LocalizedName>;
interface V2Names {
  windows?: PlatformNames;
  macintosh?: PlatformNames;
  unicode?: PlatformNames;
}

/**
 * Extract the font family name from a parsed opentype.js v2 font.
 * Prefers Korean name, falls back to English, then getEnglishName().
 */
function extractFamilyName(font: opentype.Font): string {
  const names = font.names as unknown as V2Names;
  const platforms: Array<PlatformNames | undefined> = [
    names.windows,
    names.macintosh,
    names.unicode,
  ];
  for (const lang of ['ko', 'en']) {
    for (const platform of platforms) {
      const family = platform?.fontFamily;
      if (family && typeof family[lang] === 'string') return family[lang];
    }
  }
  return font.getEnglishName?.('fontFamily') ?? '';
}

const MAX_FONT_FILE_SIZE = 50 * 1024 * 1024;

const ALLOWED_FONT_EXTENSIONS = new Set(['.ttf', '.otf']);

const EMPTY_SELECT = '';

const fontFormSchema = z.object({
  name: z.string().min(1, '글꼴명을 입력하세요').max(128, '글꼴명은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional().default(''),
  fileName: z.string().min(1, '파일명을 입력하세요').max(256, '파일명은 256자 이하여야 합니다'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
  titleUid: z.union([z.literal(EMPTY_SELECT), z.string().uuid()]),
});

export type FontFormData = z.infer<typeof fontFormSchema>;

const PREVIEW_TEXT_LINES = [
  '가나다라마바사아자차카타파하',
  'ABCDEFGHabcdefgh 0123456789',
  '신문 지면 디자인을 위한 글꼴 미리보기',
] as const;

const FONT_SIZES = [14, 18, 24] as const;

let fontFaceCounter = 0;

/**
 * Dynamically load a @font-face and return a cleanup function.
 * For create mode: uses a Blob URL from the selected File.
 * For edit mode: uses the server font file endpoint.
 */
function useFontPreview(
  open: boolean,
  isEdit: boolean,
  fontUid: string | undefined,
  selectedFile: File | null,
  onLoadFontPreview?: (uid: string) => Promise<string>,
): { fontFamily: string | null; loading: boolean } {
  const [fontFamily, setFontFamily] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) {
      setFontFamily(null);
      return;
    }

    let cancelled = false;
    const instanceId = `font-preview-${++fontFaceCounter}`;
    const familyName = instanceId;

    async function loadFromServer(uid: string): Promise<void> {
      setLoading(true);
      try {
        const url = onLoadFontPreview
          ? await onLoadFontPreview(uid)
          : `${getApiOrigin()}/resources/fonts/${encodeURIComponent(uid)}/file`;
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) {
          if (!cancelled) setFontFamily(null);
          return;
        }
        const blob = await res.blob();
        if (cancelled) return;
        const blobUrl = URL.createObjectURL(blob);
        const face = new FontFace(familyName, `url("${blobUrl}")`);
        const loaded = await face.load();
        if (cancelled) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        document.fonts.add(loaded);
        setFontFamily(familyName);
      } catch {
        if (!cancelled) setFontFamily(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    async function loadFromFile(file: File): Promise<void> {
      setLoading(true);
      try {
        const buffer = await file.arrayBuffer();
        if (cancelled) return;
        const blob = new Blob([buffer], { type: file.type || 'font/ttf' });
        const blobUrl = URL.createObjectURL(blob);
        const face = new FontFace(familyName, `url("${blobUrl}")`);
        const loaded = await face.load();
        if (cancelled) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        document.fonts.add(loaded);
        setFontFamily(familyName);
      } catch {
        if (!cancelled) setFontFamily(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    if (isEdit && fontUid) {
      void loadFromServer(fontUid);
    } else if (selectedFile) {
      void loadFromFile(selectedFile);
    }

    return () => {
      cancelled = true;
      const faces = document.fonts.values();
      const toRemove: FontFace[] = [];
      for (const f of faces) {
        if (f.family === familyName) toRemove.push(f);
      }
      for (const f of toRemove) {
        document.fonts.delete(f);
      }
      setFontFamily(null);
    };
  }, [open, isEdit, fontUid, selectedFile, onLoadFontPreview]);

  return { fontFamily, loading };
}

interface FontDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  font?: FontResponse | undefined;
  titles: TitleResponse[];
  onLoadData: (uid: string) => Promise<FontResponse>;
  onLoadFontPreview?: (uid: string) => Promise<string>;
  onSubmit: (data: FontFormData, isEdit: boolean, fontUid?: string, file?: File) => Promise<void>;
  onDelete: (fontUid: string) => Promise<void>;
}

/**
 * Create/edit dialog for a font — the CTS font dialog implementation adapted to
 * the DTP title-scoped font model. On create a `.ttf`/`.otf` file is required and
 * uploaded as multipart; on edit only metadata (`name`, `description`,
 * `fileName`, `sort`, `isUse`) is editable and the server-side font is previewed.
 *
 * @param props - Dialog state, title list, target font, and submit/delete handlers.
 * @returns The dialog element (plus a delete confirmation dialog in edit mode).
 * @throws This component does not throw; errors are rendered inline.
 */
export function FontDialog({
  open,
  onOpenChange,
  onSaved,
  font,
  titles,
  onLoadData,
  onLoadFontPreview,
  onSubmit,
  onDelete,
}: FontDialogProps): React.ReactElement {
  const isEdit = font !== undefined;

  const [form, setForm] = React.useState<FontFormData>({
    name: '',
    description: '',
    fileName: '',
    sort: 0,
    isUse: true,
    titleUid: EMPTY_SELECT,
  });
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [serverFileSize, setServerFileSize] = React.useState<number>(0);
  const [serverExtension, setServerExtension] = React.useState<string>('');
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const { fontFamily: previewFontFamily, loading: fontLoading } = useFontPreview(
    open,
    isEdit,
    font?.uid,
    selectedFile,
    onLoadFontPreview,
  );

  React.useEffect(() => {
    if (!open) return;
    if (font) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(font.uid);
          setForm({
            name: fresh.name,
            description: fresh.description ?? '',
            fileName: fresh.fileName,
            sort: fresh.sort,
            isUse: fresh.isUse,
            titleUid: fresh.titleUid ?? EMPTY_SELECT,
          });
          setServerFileSize(fresh.fileSize);
          setServerExtension(fresh.extension);
        } catch (err) {
          const message =
            err instanceof Error ? err.message : String(err) || '요청을 처리할 수 없습니다.';
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm({
        name: '',
        description: '',
        fileName: '',
        sort: 0,
        isUse: true,
        titleUid: EMPTY_SELECT,
      });
      setServerFileSize(0);
      setServerExtension('');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, font, onLoadData]);

  const handleFileChange = React.useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        setSelectedFile(null);
        return;
      }

      const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
      if (!ALLOWED_FONT_EXTENSIONS.has(ext)) {
        setError('지원하지 않는 글꼴 형식입니다. (.ttf, .otf만 가능)');
        e.target.value = '';
        setSelectedFile(null);
        return;
      }

      if (file.size > MAX_FONT_FILE_SIZE) {
        setError(`파일 크기가 50MB를 초과합니다. (현재: ${formatFileSize(file.size)})`);
        e.target.value = '';
        setSelectedFile(null);
        return;
      }

      file
        .arrayBuffer()
        .then((buffer) => {
          let parsed: opentype.Font;
          try {
            parsed = opentype.parse(buffer);
          } catch {
            setError('유효하지 않은 글꼴 파일입니다. 파일이 손상되었을 수 있습니다.');
            e.target.value = '';
            setSelectedFile(null);
            return;
          }

          const familyName = extractFamilyName(parsed);

          setError(null);
          setSelectedFile(file);
          setForm((prev) => ({
            ...prev,
            fileName: file.name,
            ...(prev.name.trim() === '' && familyName ? { name: familyName } : {}),
          }));
        })
        .catch(() => {
          setError('글꼴 파일을 읽을 수 없습니다.');
          e.target.value = '';
          setSelectedFile(null);
        });
    },
    [],
  );

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();

      if (!isEdit && !selectedFile) {
        setError('글꼴 파일을 선택하세요.');
        return;
      }

      const result = fontFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, isEdit, font?.uid, selectedFile ?? undefined);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : String(err) || '요청을 처리할 수 없습니다.';
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, font, selectedFile, onSaved, onOpenChange, onSubmit],
  );

  const handleDelete = React.useCallback(async () => {
    if (!font) return;

    setSubmitting(true);
    try {
      await onDelete(font.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message =
        err instanceof Error ? err.message : String(err) || '요청을 처리할 수 없습니다.';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [font, onOpenChange, onSaved, onDelete]);

  const hasPreview = previewFontFamily !== null || fontLoading;
  const selectedTitleName =
    titles.find((title) => title.uid === form.titleUid)?.name ?? '공용 (전체 출판물)';

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(v, eventDetails) => {
          if (v || eventDetails.reason === 'close-press') {
            onOpenChange(v);
          }
        }}
        disablePointerDismissal
      >
        <DialogContent
          className={hasPreview ? 'sm:max-w-3xl' : 'sm:max-w-md'}
          disablePointerDismissal
          showCloseButton={false}
        >
          <DialogHeader>
            <DialogTitle>{isEdit ? '글꼴 수정' : '글꼴 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? '글꼴 정보를 수정합니다. 글꼴 파일은 변경할 수 없습니다.'
                : '새로운 글꼴을 등록합니다. 글꼴 파일(.ttf, .otf)을 선택하세요.'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          <div className={hasPreview ? 'grid grid-cols-1 md:grid-cols-[1fr_1fr] gap-6' : ''}>
            <div>
              {loading ? (
                <div className="flex items-center justify-center py-8 text-muted-foreground">
                  불러오는 중...
                </div>
              ) : (
                <form id="font-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
                  {isEdit && font && (
                    <div className="grid gap-2">
                      <Label htmlFor="uid">고유 ID</Label>
                      <Input id="uid" value={font.uid} disabled />
                    </div>
                  )}
                  <div className="grid gap-2">
                    <Label htmlFor="name">
                      글꼴명 <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="name"
                      value={form.name}
                      onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="글꼴명을 입력하세요"
                    />
                    {fieldErrors.name && (
                      <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="description">설명</Label>
                    <Textarea
                      id="description"
                      value={form.description ?? ''}
                      onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                      placeholder="글꼴 설명 (선택)"
                    />
                    {fieldErrors.description && (
                      <p className="text-sm text-destructive">
                        {fieldErrors.description.join(', ')}
                      </p>
                    )}
                  </div>

                  {!isEdit ? (
                    <div className="grid gap-2">
                      <Label>
                        글꼴 파일 <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        ref={fileInputRef}
                        id="fontFile"
                        type="file"
                        accept=".ttf,.otf"
                        onChange={handleFileChange}
                      />
                      {selectedFile && (
                        <p className="text-xs text-muted-foreground">
                          {selectedFile.name} ({formatFileSize(selectedFile.size)})
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-2">
                      <Label>글꼴 파일</Label>
                      <div className="flex items-center gap-2 border bg-muted/50 px-3 py-2 text-sm">
                        <span className="flex-1 truncate">{form.fileName}</span>
                        <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-mono text-muted-foreground">
                          .{serverExtension}
                        </span>
                        <span className="text-muted-foreground">
                          {formatFileSize(serverFileSize)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        등록된 글꼴 파일은 변경할 수 없습니다.
                      </p>
                    </div>
                  )}

                  <div className="grid gap-2">
                    <Label htmlFor="fileName">
                      파일명
                      {isEdit && <span className="text-destructive"> *</span>}
                      {!isEdit && (
                        <span className="text-xs text-muted-foreground"> (자동 입력)</span>
                      )}
                    </Label>
                    <Input
                      id="fileName"
                      value={form.fileName}
                      onChange={(e) => setForm((prev) => ({ ...prev, fileName: e.target.value }))}
                      placeholder={isEdit ? '파일명을 입력하세요' : '파일 선택 시 자동 입력됩니다'}
                      readOnly={!isEdit}
                    />
                    {fieldErrors.fileName && (
                      <p className="text-sm text-destructive">{fieldErrors.fileName.join(', ')}</p>
                    )}
                  </div>

                  {isEdit && (
                    <div className="grid gap-2">
                      <Label>파일 크기</Label>
                      <Input id="fileSize" value={formatFileSize(serverFileSize)} disabled />
                    </div>
                  )}

                  {!isEdit ? (
                    <div className="grid gap-2">
                      <Label htmlFor="titleUid">소속 출판물</Label>
                      <Select
                        value={form.titleUid}
                        onValueChange={(value) => {
                          if (value !== null) setForm((prev) => ({ ...prev, titleUid: value }));
                        }}
                      >
                        <SelectTrigger id="titleUid" className="w-full">
                          <SelectValue placeholder="소속 출판물">{selectedTitleName}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={EMPTY_SELECT}>공용 (전체 출판물)</SelectItem>
                          {titles.map((title) => (
                            <SelectItem key={title.uid} value={title.uid}>
                              {title.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : (
                    <div className="grid gap-2">
                      <Label>소속 출판물</Label>
                      <Input value={selectedTitleName} disabled />
                    </div>
                  )}

                  <div className="grid gap-2">
                    <Label htmlFor="sort">정렬 순서</Label>
                    <UnitInput
                      id="sort"
                      min={0}
                      step={1}
                      placeholder="0"
                      value={form.sort}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, sort: Number(e.target.value) || 0 }))
                      }
                      showStepButtons2
                    />
                    <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                    {fieldErrors.sort && (
                      <p className="text-sm text-destructive">{fieldErrors.sort.join(', ')}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="isUse"
                      type="checkbox"
                      checked={form.isUse}
                      onChange={(e) => setForm((prev) => ({ ...prev, isUse: e.target.checked }))}
                      className="size-4 rounded border border-input"
                    />
                    <Label htmlFor="isUse">사용 여부</Label>
                  </div>
                </form>
              )}
            </div>

            {hasPreview && (
              <div className="border bg-muted/30 p-4">
                <h3 className="mb-3 text-sm font-medium text-muted-foreground">미리보기</h3>
                {fontLoading ? (
                  <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
                    글꼴 로딩 중...
                  </div>
                ) : previewFontFamily ? (
                  <div className="space-y-6">
                    {FONT_SIZES.map((size) => (
                      <div key={size}>
                        <p className="mb-1 text-xs text-muted-foreground">{size}px</p>
                        {PREVIEW_TEXT_LINES.map((line, i) => (
                          <p
                            key={`${size}-${i}`}
                            style={{
                              fontFamily: `"${previewFontFamily}", serif`,
                              fontSize: size,
                              lineHeight: 1.4,
                            }}
                          >
                            {line}
                          </p>
                        ))}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
                    글꼴을 미리볼 수 없습니다.
                  </div>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            {isEdit && (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setDeleteAlertOpen(true)}
                disabled={submitting}
                className="mr-auto"
              >
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="font-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && font && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>글꼴 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{font.name}&quot; 글꼴을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => void handleDelete()}
                disabled={submitting}
              >
                {submitting ? '삭제 중...' : '삭제'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
