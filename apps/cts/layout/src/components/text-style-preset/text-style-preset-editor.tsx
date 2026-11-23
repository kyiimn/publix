import * as React from 'react';
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  cn,
} from '@publix/ui';
import { Trash2, Plus, Pencil } from 'lucide-react';
import { TextStylePresetItemDialog } from './text-style-preset-item-dialog';
import {
  STYLE_ENTRY_DEFINITIONS,
  type StyleEntry,
  useEntryDisplayValue,
} from './text-style-preset-entries';
import type { FontOption, ColorOption } from '@publix/layout-editor';
import type { MediaResponse, TextStyleType } from '@publix/cts-dto';

/** 폼 상태. 편집 중인 uid는 내부 관리용으로 별도 전달된다. */
export type TextStylePresetEditorForm = {
  styleType: TextStyleType;
  name: string;
  sort: number;
  isUse: boolean;
  entries: StyleEntry[];
};

export type TextStylePresetEditorMode = 'view' | 'edit' | 'create';

interface TextStylePresetEditorProps {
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
  submitting: boolean;
  fieldErrors: Record<string, string[]>;
  formError: string | null;
  fontOptions: FontOption[];
  colorOptions: ColorOption[];
  onSubmit: () => void;
  onCancel: () => void;
  onDelete: () => void;
}

/**
 * 스타일 프리셋 우측 폼. 읽기전용(미리보기)과 편집 모드를 지원한다.
 *
 * - `mode === 'view'`: 선택된 프리셋의 스타일 리스트를 미리보기로 표시하고
 *   삭제/저장/취소 버튼을 비활성화한다.
 * - `mode === 'edit' | 'create'`: 이름/정렬/사용유무/스타일 리스트를 편집한다.
 *   리스트 하단 툴바에서 항목을 추가(다이얼로그)/제거/편집한다.
 *
 * @param props - 에디터 props
 * @returns 폼 엘리먼트. 선택된 항목이 없으면 안내 문구를 표시한다.
 * @throws 이 컴포넌트는 예외를 발생시키지 않습니다.
 */
export function TextStylePresetEditor({
  mode,
  form,
  setForm,
  uid,
  mediaUid,
  medias,
  onMediaChange,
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
  const [itemDialogOpen, setItemDialogOpen] = React.useState(false);
  const [itemEditIndex, setItemEditIndex] = React.useState<number | undefined>(undefined);
  const formatDisplay = useEntryDisplayValue(form.entries);

  const handleAddEntry = React.useCallback((entry: StyleEntry): void => {
    setForm((prev) => ({ ...prev, entries: [...prev.entries, entry] }));
  }, [setForm]);

  const handleEditEntry = React.useCallback((entry: StyleEntry): void => {
    setForm((prev) => {
      if (itemEditIndex === undefined) return prev;
      const entries = [...prev.entries];
      entries[itemEditIndex] = entry;
      return { ...prev, entries };
    });
  }, [itemEditIndex, setForm]);

  const handleRemoveEntry = React.useCallback((index: number): void => {
    setForm((prev) => {
      const entries = prev.entries.filter((_, i) => i !== index);
      return { ...prev, entries };
    });
  }, [setForm]);

  const handleItemDoubleClick = React.useCallback((index: number): void => {
    if (isReadOnly) return;
    setItemEditIndex(index);
    setItemDialogOpen(true);
  }, [isReadOnly]);

  const handleSubmit = React.useCallback((e: React.FormEvent): void => {
    e.preventDefault();
    onSubmit();
  }, [onSubmit]);

  const entryLabel = (entry: StyleEntry): string => {
    const def = STYLE_ENTRY_DEFINITIONS.find((d) => d.group === entry.group && d.key === entry.key);
    return def !== undefined ? `${def.label}: ${formatDisplay(def, entry.value)}` : String(entry.value);
  };

  return (
    <div className="flex flex-col gap-4 flex-1 min-h-0 overflow-hidden">
      <h2 className="text-lg font-semibold">
        {mode === 'create' ? '스타일 추가' : mode === 'edit' ? '스타일 수정' : '스타일 미리보기'}
      </h2>
      {formError && (
        <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {formError}
        </div>
      )}
      {form.entries.length === 0 && mode === 'view' ? (
        <div className="flex flex-1 items-center justify-center border border-dashed text-sm text-muted-foreground">
          좌측 목록에서 항목을 선택하세요
        </div>
      ) : (
        <form id="text-style-preset-form" onSubmit={handleSubmit} className="flex flex-col gap-4 flex-1 min-h-0 overflow-hidden">
          {mode !== 'create' && uid && (
            <div className="grid gap-2">
              <Label htmlFor="preset-uid">UID</Label>
              <Input id="preset-uid" value={uid} disabled />
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor="preset-media">매체 <span className="text-destructive">*</span></Label>
            <Select
              value={mediaUid}
              onValueChange={(val) => { if (val !== null) onMediaChange(val); }}
              disabled={isReadOnly || submitting || mode !== 'create'}
            >
              <SelectTrigger id="preset-media" className="w-full">
                <SelectValue placeholder="매체를 선택하세요">
                  {mediaUid !== '' ? (medias.find((m) => m.uid === mediaUid)?.name ?? '매체를 선택하세요') : '매체를 선택하세요'}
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
              <p className="text-sm text-destructive">{fieldErrors.mediaUid.join(', ')}</p>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="preset-styleType">스타일 종류 <span className="text-destructive">*</span></Label>
            <Select
              value={form.styleType}
              onValueChange={(val) => {
                if (val === 'PARAGRAPH' || val === 'CHARACTER') {
                  setForm((prev) => ({
                    ...prev,
                    styleType: val,
                    entries: val === 'CHARACTER' ? prev.entries.filter((e) => e.group !== 'text-frame') : prev.entries,
                  }));
                }
              }}
              disabled={isReadOnly || submitting || mode === 'edit'}
            >
              <SelectTrigger id="preset-styleType" className="w-full">
                <SelectValue>
                  {form.styleType === 'CHARACTER' ? '문자 스타일' : '문단 스타일'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="PARAGRAPH">문단 스타일</SelectItem>
                <SelectItem value="CHARACTER">문자 스타일</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="preset-name">이름 <span className="text-destructive">*</span></Label>
            <Input
              id="preset-name"
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="스타일 이름을 입력하세요"
              maxLength={128}
              disabled={isReadOnly || submitting || mode === 'edit'}
            />
            {fieldErrors.name && (
              <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
            )}
            {mode === 'edit' && (
              <p className="text-xs text-muted-foreground">
                스타일 이름은 문서 참조 토큰이므로 생성 후 수정할 수 없습니다.
              </p>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="preset-sort">정렬 순서</Label>
            <Input
              id="preset-sort"
              type="number"
              value={form.sort}
              onChange={(e) => setForm((prev) => ({ ...prev, sort: Number(e.target.value) }))}
              placeholder="0"
              disabled={isReadOnly || submitting}
            />
            <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
            {fieldErrors.sort && (
              <p className="text-sm text-destructive">{fieldErrors.sort.join(', ')}</p>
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
            <Label htmlFor="preset-isUse">사용 여부</Label>
          </div>

          <div className="flex flex-col gap-2 flex-1 min-h-0">
            <Label>스타일 데이터</Label>
            <div className="flex flex-col gap-1 flex-1 min-h-24 overflow-y-auto border p-2">
              {form.entries.map((entry, index) => (
                <div
                  key={`${entry.group}-${entry.key}`}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded px-2 py-1.5 text-sm',
                    !isReadOnly && 'cursor-pointer hover:bg-muted/60',
                  )}
                  onDoubleClick={() => handleItemDoubleClick(index)}
                >
                  <span className="truncate">{entryLabel(entry)}</span>
                  {!isReadOnly && (
                    <span className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-6"
                        onClick={() => { setItemEditIndex(index); setItemDialogOpen(true); }}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-6 text-destructive"
                        onClick={() => handleRemoveEntry(index)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </span>
                  )}
                </div>
              ))}
              {form.entries.length === 0 && (
                <div className="flex items-center justify-center py-4 text-xs text-muted-foreground">
                  스타일 항목을 추가하세요
                </div>
              )}
            </div>
            {!isReadOnly && (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => { setItemEditIndex(undefined); setItemDialogOpen(true); }}
                  disabled={submitting}
                >
                  <Plus />
                  추가
                </Button>
              </div>
            )}
            {fieldErrors.entries && (
              <p className="text-sm text-destructive">{fieldErrors.entries.join(', ')}</p>
            )}
          </div>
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

      <TextStylePresetItemDialog
        open={itemDialogOpen}
        onOpenChange={(open) => {
          setItemDialogOpen(open);
          if (!open) setItemEditIndex(undefined);
        }}
        onSubmit={itemEditIndex === undefined ? handleAddEntry : handleEditEntry}
        styleType={form.styleType}
        initial={itemEditIndex === undefined ? undefined : form.entries[itemEditIndex]}
        existingEntries={form.entries}
        fontOptions={fontOptions}
        colorOptions={colorOptions}
      />
    </div>
  );
}