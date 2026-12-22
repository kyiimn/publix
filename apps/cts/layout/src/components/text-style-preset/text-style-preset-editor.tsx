import * as React from 'react';
import {
  Button,
  Input,
  UnitInput,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
} from '@publix/ui';
import {
  resolveNamedStyle,
  type NamedStyleDefinition,
  type ParagraphStyle,
  type TextStyle,
} from 'layout-element/react';
import {
  TextStyleCategoryEditor,
  TextStylePreviewBox,
  applyStylePatch,
  sanitizePartialStyle,
  wouldCreateBasedOnCycle,
  type ColorOption,
  type FontOption,
} from '@publix/layout-editor';
import type { MediaResponse, TextStylePresetResponse, TextStyleType } from '@publix/cts-dto';

const NO_BASED_ON = '__none__';
const NO_NEXT_STYLE = '__same__';

export type TextStylePresetEditorForm = {
  styleType: TextStyleType;
  name: string;
  sort: number;
  isUse: boolean;
  basedOn?: string | undefined;
  nextStyle?: string | undefined;
  textStyle: Partial<TextStyle>;
  paragraphStyle: Partial<ParagraphStyle>;
};

export type TextStylePresetEditorMode = 'view' | 'edit' | 'create';

type TextStylePresetEditorProps = {
  mode: TextStylePresetEditorMode;
  form: TextStylePresetEditorForm;
  setForm: React.Dispatch<React.SetStateAction<TextStylePresetEditorForm>>;
  /** 편집 대상 uid (수정 시). create 모드에서는 undefined */
  uid?: string | undefined;
  /** 생성/편집 대상 매체 uid. 수정 모드에서는 매체가 고정되어 표시만 한다 */
  mediaUid: string;
  /** 매체 목록 — Select 옵션 */
  medias: MediaResponse[];
  /** 매체 Select 변경 콜백 — create 모드에서만 호출된다 */
  onMediaChange: (mediaUid: string) => void;
  /** 동일 매체·동일 타입 스타일 목록 (basedOn/nextStyle 후보 및 미리보기 해석용) */
  allPresets?: readonly TextStylePresetResponse[];
  submitting: boolean;
  fieldErrors: Record<string, string[]>;
  formError: string | null;
  fontOptions: FontOption[];
  colorOptions: ColorOption[];
  onSubmit: () => void;
  onCancel: () => void;
  onDelete: () => void;
};

/**
 * 어드민 스타일 프리셋 우측 편집기 (InDesign Style Options 방식).
 * 인앱 NamedStyleDialog와 동일한 TextStyleCategoryEditor + TextStylePreviewBox를 사용한다.
 */
export function TextStylePresetEditor({
  mode,
  form,
  setForm,
  uid,
  mediaUid,
  medias,
  onMediaChange,
  allPresets = [],
  submitting,
  fieldErrors,
  formError,
  fontOptions,
  colorOptions,
  onSubmit,
  onCancel,
  onDelete,
}: TextStylePresetEditorProps): React.ReactElement {
  const isReadOnly = mode === 'view';
  const [showPreview, setShowPreview] = React.useState(false);

  const sameMediaTypePresets = React.useMemo(
    () =>
      allPresets.filter(
        (p) =>
          p.mediaUid === mediaUid &&
          p.styleType === form.styleType,
      ),
    [allPresets, mediaUid, form.styleType],
  );

  const namedDefinitions = React.useMemo<NamedStyleDefinition[]>(
    () =>
      sameMediaTypePresets.map((p) => ({
        name: p.name,
        ...(p.styleType === 'CHARACTER' && { type: 'character' as const }),
        ...(p.data.basedOn !== undefined && { basedOn: p.data.basedOn }),
        ...(p.styleType !== 'CHARACTER' && p.data.nextStyle !== undefined && { nextStyle: p.data.nextStyle }),
        ...(p.data.textStyle !== undefined && { textStyle: p.data.textStyle as Partial<TextStyle> }),
        ...(p.styleType !== 'CHARACTER' && p.data.paragraphStyle !== undefined && {
          paragraphStyle: p.data.paragraphStyle as Partial<ParagraphStyle>,
        }),
      })),
    [sameMediaTypePresets],
  );

  const basedOnCandidates = React.useMemo(() => {
    const targetName = form.name.trim();
    return sameMediaTypePresets.filter((p) => {
      if (targetName && wouldCreateBasedOnCycle(p.name, targetName, namedDefinitions)) {
        return false;
      }
      return true;
    });
  }, [sameMediaTypePresets, namedDefinitions, form.name]);

  const basedOnResolved = React.useMemo(() => {
    if (!form.basedOn) return null;
    return resolveNamedStyle(
      form.basedOn,
      namedDefinitions,
      form.styleType === 'CHARACTER' ? 'character' : 'paragraph',
    );
  }, [form.basedOn, namedDefinitions, form.styleType]);

  const handleSubmit = React.useCallback(
    (e: React.FormEvent): void => {
      e.preventDefault();
      onSubmit();
    },
    [onSubmit],
  );

  const hasAnyStyleData =
    Object.keys(sanitizePartialStyle(form.textStyle as Record<string, unknown>) ?? {}).length > 0 ||
    (form.styleType === 'PARAGRAPH' &&
      Object.keys(sanitizePartialStyle(form.paragraphStyle as Record<string, unknown>) ?? {}).length > 0);

  const hasEmptyView =
    mode === 'view' &&
    !uid &&
    !hasAnyStyleData;

  return (
    <div className="flex flex-col gap-3 flex-1 min-h-0 overflow-hidden">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">
          {mode === 'create' ? '스타일 추가' : mode === 'edit' ? '스타일 수정' : '스타일 미리보기'}
        </h2>
        {!hasEmptyView && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setShowPreview((prev) => !prev)}
          >
            {showPreview ? '미리보기 닫기' : '미리보기'}
          </Button>
        )}
      </div>

      {formError && (
        <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {formError}
        </div>
      )}

      {hasEmptyView ? (
        <div className="flex flex-1 items-center justify-center border border-dashed text-sm text-muted-foreground">
          좌측 목록에서 항목을 선택하세요
        </div>
      ) : (
        <form
          id="text-style-preset-form"
          onSubmit={handleSubmit}
          className="flex flex-col gap-3 flex-1 min-h-0 overflow-y-auto pr-1"
        >
          {mode !== 'create' && uid && (
            <div className="grid gap-1.5">
              <Label htmlFor="preset-uid" className="text-xs">고유 ID</Label>
              <Input id="preset-uid" value={uid} disabled />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="preset-media" className="text-xs">
                매체 <span className="text-destructive">*</span>
              </Label>
              <Select
                value={mediaUid}
                onValueChange={(val) => {
                  if (val !== null) onMediaChange(val);
                }}
                disabled={isReadOnly || submitting || mode !== 'create'}
              >
                <SelectTrigger id="preset-media" className="w-full h-8 text-xs">
                  <SelectValue placeholder="매체를 선택하세요">
                    {mediaUid !== ''
                      ? (medias.find((m) => m.uid === mediaUid)?.name ?? '매체를 선택하세요')
                      : '매체를 선택하세요'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {medias.map((media) => (
                    <SelectItem key={media.uid} value={media.uid}>
                      {media.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {fieldErrors.mediaUid && (
                <p className="text-xs text-destructive">{fieldErrors.mediaUid.join(', ')}</p>
              )}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="preset-styleType" className="text-xs">
                스타일 종류 <span className="text-destructive">*</span>
              </Label>
              <Select
                value={form.styleType}
                onValueChange={(val) => {
                  if (val === 'PARAGRAPH' || val === 'CHARACTER') {
                    setForm((prev) => ({
                      ...prev,
                      styleType: val,
                      ...(val === 'CHARACTER' && {
                        nextStyle: undefined,
                        paragraphStyle: {},
                      }),
                    }));
                  }
                }}
                disabled={isReadOnly || submitting || mode === 'edit'}
              >
                <SelectTrigger id="preset-styleType" className="w-full h-8 text-xs">
                  <SelectValue>
                    {form.styleType === 'CHARACTER' ? '문자 스타일' : '단락 스타일'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="PARAGRAPH">단락 스타일</SelectItem>
                  <SelectItem value="CHARACTER">문자 스타일</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 grid gap-1.5">
              <Label htmlFor="preset-name" className="text-xs">
                이름 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="preset-name"
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="스타일 이름을 입력하세요"
                maxLength={128}
                disabled={isReadOnly || submitting || mode === 'edit'}
                className="h-8 text-xs"
              />
              {fieldErrors.name && (
                <p className="text-xs text-destructive">{fieldErrors.name.join(', ')}</p>
              )}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="preset-sort" className="text-xs">정렬 순서</Label>
              <UnitInput
                id="preset-sort"
                min={0}
                step={1}
                placeholder="0"
                value={form.sort}
                onChange={(e) => setForm((prev) => ({ ...prev, sort: Number(e.target.value) || 0 }))}
                disabled={isReadOnly || submitting}
                showStepButtons2
              />
              {fieldErrors.sort && (
                <p className="text-xs text-destructive">{fieldErrors.sort.join(', ')}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label className="text-xs">기준 스타일</Label>
              <Select
                value={form.basedOn ?? NO_BASED_ON}
                disabled={isReadOnly || submitting}
                onValueChange={(v) =>
                  setForm((prev) => ({
                    ...prev,
                    basedOn: v === NO_BASED_ON || v === null ? undefined : v,
                  }))
                }
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue>{form.basedOn ?? '[기준 스타일 없음]'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_BASED_ON}>[기준 스타일 없음]</SelectItem>
                  {basedOnCandidates.map((c) => (
                    <SelectItem key={c.uid} value={c.name}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {form.styleType === 'PARAGRAPH' && (
              <div className="grid gap-1.5">
                <Label className="text-xs">다음 스타일</Label>
                <Select
                  value={form.nextStyle ?? NO_NEXT_STYLE}
                  disabled={isReadOnly || submitting}
                  onValueChange={(v) =>
                    setForm((prev) => ({
                      ...prev,
                      nextStyle: v === NO_NEXT_STYLE || v === null ? undefined : v,
                    }))
                  }
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue>{form.nextStyle ?? '[동일 스타일 유지]'}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_NEXT_STYLE}>[동일 스타일 유지]</SelectItem>
                    {sameMediaTypePresets.map((c) => (
                      <SelectItem key={c.uid} value={c.name}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              id="preset-isUse"
              type="checkbox"
              checked={form.isUse}
              onChange={(e) => setForm((prev) => ({ ...prev, isUse: e.target.checked }))}
              className="size-4 rounded border border-input"
              disabled={isReadOnly || submitting}
            />
            <Label htmlFor="preset-isUse" className="text-xs">사용 여부</Label>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs">스타일 속성</Label>
            <TextStyleCategoryEditor
              textStyle={form.textStyle}
              paragraphStyle={form.paragraphStyle}
              onTextStyleChange={(patch) =>
                setForm((prev) => ({
                  ...prev,
                  textStyle: applyStylePatch(prev.textStyle as Record<string, unknown>, patch as Record<string, unknown>) as Partial<TextStyle>,
                }))
              }
              onParagraphStyleChange={(patch) =>
                setForm((prev) => ({
                  ...prev,
                  paragraphStyle: applyStylePatch(prev.paragraphStyle as Record<string, unknown>, patch as Record<string, unknown>) as Partial<ParagraphStyle>,
                }))
              }
              fontOptions={fontOptions}
              colorOptions={colorOptions}
              mode={form.styleType === 'CHARACTER' ? 'character' : 'paragraph'}
              disabled={isReadOnly || submitting}
              allowUnset
              emptyUndefinedParagraphFields
              {...(basedOnResolved !== null && {
                inheritedTextStyle: basedOnResolved.textStyle,
                inheritedParagraphStyle: basedOnResolved.paragraphStyle,
              })}
            />
            {fieldErrors.entries && (
              <p className="text-xs text-destructive">{fieldErrors.entries.join(', ')}</p>
            )}
          </div>

          {showPreview && (
            <TextStylePreviewBox
              textStyle={basedOnResolved ? { ...basedOnResolved.textStyle, ...form.textStyle } : form.textStyle}
              paragraphStyle={
                basedOnResolved ? { ...basedOnResolved.paragraphStyle, ...form.paragraphStyle } : form.paragraphStyle
              }
              idPrefix="admin-preset-preview"
            />
          )}
        </form>
      )}

      <Separator className="mt-1" />
      <div className="flex items-center gap-2 pt-1">
        {mode !== 'create' && (
          <Button
            type="button"
            variant="destructive"
            className="mr-auto"
            onClick={onDelete}
            disabled={isReadOnly || submitting}
          >
            삭제
          </Button>
        )}
        <div className="flex-1" />
        <Button type="button" variant="outline" onClick={onCancel} disabled={isReadOnly || submitting}>
          취소
        </Button>
        <Button
          type="submit"
          form="text-style-preset-form"
          disabled={isReadOnly || submitting}
        >
          {submitting ? '저장 중...' : '저장'}
        </Button>
      </div>
    </div>
  );
}
