import * as React from 'react';
import { FileIcon, UploadIcon } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import type { MediaFormData, MediaSelectOption, MediaType } from './types';
import { IMAGE_TYPE_OPTIONS } from './types';
import { getSelectLabel } from './utils';

type MediaDialogMode = 'create' | 'edit';

export type MediaUploadDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: MediaDialogMode;
  mediaType: MediaType;
  mediaUid: string;
  editions: MediaSelectOption[];
  sections: MediaSelectOption[];
  regions: MediaSelectOption[];
  form: MediaFormData;
  setForm: React.Dispatch<React.SetStateAction<MediaFormData>>;
  onSubmit: (data: MediaFormData, file: File | null) => Promise<void>;
  onCancel: () => void;
  onDelete: () => void;
  submitting: boolean;
  formError: string | null;
  fieldErrors: Record<string, string[]>;
  submitLabel?: string;
  titleLabel?: string;
};

export const MediaUploadDialog = ({
  open,
  onOpenChange,
  mode,
  mediaType,
  editions,
  sections,
  regions,
  form: initialForm,
  setForm,
  onSubmit,
  onCancel,
  onDelete,
  submitting,
  formError,
  fieldErrors,
}: MediaUploadDialogProps): React.ReactElement => {
  const isCreate = mode === 'create';
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const isImage = mediaType === 'image';
  const regionLabel = isImage ? '지역' : '광고지역';
  const regionPlaceholder = isImage ? '지역을 선택하세요' : '광고지역을 선택하세요';

  React.useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setDragOver(false);
    }
  }, [open]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    setForm((prev) => {
      if (prev.title.trim() === '') {
        return { ...prev, title: file.name };
      }
      return prev;
    });
    if (file.type.startsWith('image/')) {
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(img.src);
      };
      img.src = URL.createObjectURL(file);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      setSelectedFile(file);
      setForm((prev) => {
        if (prev.title.trim() === '') {
          return { ...prev, title: file.name };
        }
        return prev;
      });
    }
  };

  const renderFieldError = (key: keyof MediaFormData): React.ReactNode => {
    const errors = fieldErrors[key];
    if (!errors || errors.length === 0) return null;
    return <p className="text-sm text-destructive">{errors.join(', ')}</p>;
  };

  const onFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void onSubmit(initialForm, selectedFile);
  };

  const handleCancel = () => {
    onOpenChange(false);
    onCancel();
  };

  const dialogTitle = isImage
    ? (isCreate ? '이미지 추가' : '이미지 수정')
    : (isCreate ? '광고 추가' : '광고 수정');
  const dialogDescription = isImage
    ? (isCreate ? '새 이미지를 업로드합니다.' : '이미지 메타데이터를 수정합니다.')
    : (isCreate ? '새 광고를 업로드합니다.' : '광고 메타데이터를 수정합니다.');

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v && !submitting) {
          handleCancel();
        }
      }}
    >
      <DialogContent
        className="flex max-h-[90vh] max-w-[calc(100%-2rem)] flex-col gap-2 p-4 sm:max-w-2xl"
        showCloseButton={false}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{dialogTitle}</DialogTitle>
          <DialogDescription className="sr-only">{dialogDescription}</DialogDescription>
        </DialogHeader>

        <form onSubmit={onFormSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {formError && (
            <div className="mb-2 shrink-0 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {formError}
            </div>
          )}

          {isCreate && (
            <div className="mb-3 shrink-0">
              <div
                className={cn(
                  'flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6',
                  dragOver && 'border-primary bg-primary/5',
                )}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
              >
                {selectedFile ? (
                  <div className="flex items-center gap-2">
                    <FileIcon className="h-8 w-8" />
                    <span className="text-sm">{selectedFile.name}</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedFile(null)}>
                      변경
                    </Button>
                  </div>
                ) : (
                  <>
                    <UploadIcon className="h-8 w-8 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">파일을 드래그하거나 클릭하여 선택</p>
                    <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                      파일 선택
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      accept=".jpg,.jpeg,.svg,.eps,.pdf,.ai"
                      onChange={handleFileSelect}
                    />
                  </>
                )}
              </div>
            </div>
          )}

          <div className="mb-2 grid shrink-0 grid-cols-2 gap-2">
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="pubDate" className="w-20 shrink-0 justify-end">
                  게재일 <span className="text-destructive">*</span>
                </Label>
                <div className="flex-1">
                  <DatePicker
                    id="pubDate"
                    value={initialForm.pubDate}
                    onChange={(v) => setForm((prev) => ({ ...prev, pubDate: v }))}
                    placeholder="게재일을 선택하세요"
                  />
                </div>
              </div>
              {renderFieldError('pubDate')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="baseCode" className="w-20 shrink-0 justify-end">
                  분류 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="baseCode"
                  type="number"
                  value={initialForm.baseCode}
                  onChange={(e) => setForm((prev) => ({ ...prev, baseCode: Number(e.target.value) }))}
                  className="flex-1"
                />
              </div>
              {renderFieldError('baseCode')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="sectionUid" className="w-20 shrink-0 justify-end">
                  섹션 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={initialForm.sectionUid}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, sectionUid: v ?? '' }))}
                >
                  <SelectTrigger id="sectionUid" className="flex-1">
                    <SelectValue placeholder="섹션을 선택하세요">
                      {getSelectLabel(sections, initialForm.sectionUid, '섹션을 선택하세요')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {sections.map((section) => (
                      <SelectItem key={section.uid} value={section.uid}>
                        {section.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {renderFieldError('sectionUid')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="page" className="w-20 shrink-0 justify-end">
                  면 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="page"
                  type="number"
                  min={1}
                  value={initialForm.page}
                  onChange={(e) => setForm((prev) => ({ ...prev, page: Number(e.target.value) }))}
                  className="flex-1"
                />
              </div>
              {renderFieldError('page')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="editionUid" className="w-20 shrink-0 justify-end">
                  판 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={initialForm.editionUid}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, editionUid: v ?? '' }))}
                >
                  <SelectTrigger id="editionUid" className="flex-1">
                    <SelectValue placeholder="판을 선택하세요">
                      {getSelectLabel(editions, initialForm.editionUid, '판을 선택하세요')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {editions.map((edition) => (
                      <SelectItem key={edition.uid} value={edition.uid}>
                        {edition.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {renderFieldError('editionUid')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="regionUid" className="w-20 shrink-0 justify-end">
                  {regionLabel}
                </Label>
                <Select
                  value={initialForm.regionUid}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, regionUid: v ?? '' }))}
                >
                  <SelectTrigger id="regionUid" className="flex-1">
                    <SelectValue placeholder={regionPlaceholder}>
                      {initialForm.regionUid
                        ? (regions.find((r) => r.uid === initialForm.regionUid)?.name ?? regionPlaceholder)
                        : regionPlaceholder}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">선택 안 함</SelectItem>
                    {regions.map((region) => (
                      <SelectItem key={region.uid} value={region.uid}>
                        {region.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {renderFieldError('regionUid')}
            </div>

            {isImage && (
              <div className="grid gap-1">
                <div className="flex items-center gap-2">
                  <Label htmlFor="imageType" className="w-20 shrink-0 justify-end">
                    구분 <span className="text-destructive">*</span>
                  </Label>
                  <Select
                    value={initialForm.imageType}
                    onValueChange={(v) => {
                      setForm((prev) => {
                        const next = { ...prev };
                        if (!v) {
                          delete (next as { imageType?: unknown }).imageType;
                        } else {
                          (next as { imageType: 'CUT' | 'IMAGE' | 'GRAPHIC' }).imageType = v as Exclude<MediaFormData['imageType'], undefined>;
                        }
                        return next;
                      });
                    }}
                  >
                    <SelectTrigger id="imageType" className="flex-1">
                      <SelectValue placeholder="타입을 선택하세요">
                        {IMAGE_TYPE_OPTIONS.find((item) => item.value === initialForm.imageType)?.label ?? '타입을 선택하세요'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {IMAGE_TYPE_OPTIONS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {renderFieldError('imageType')}
              </div>
            )}

            <div className={cn('grid gap-1', !isImage && 'col-span-2')}>
              <div className="flex items-center gap-2">
                <Label htmlFor="isFixed" className="w-20 shrink-0 justify-end">
                  고정
                </Label>
                <div className="flex flex-1 items-center gap-2">
                  <Checkbox
                    id="isFixed"
                    checked={initialForm.isFixed}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, isFixed: checked === true }))
                    }
                  />
                  <Label htmlFor="isFixed">고정</Label>
                </div>
              </div>
              {renderFieldError('isFixed')}
            </div>

            <div className="col-span-2 grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="title" className="w-20 shrink-0 justify-end">
                  제목 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="title"
                  value={initialForm.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="제목을 입력하세요"
                  className="flex-1"
                />
              </div>
              {renderFieldError('title')}
            </div>

            <div className="col-span-2 grid gap-1">
              <div className="flex items-start gap-2">
                <Label htmlFor="description" className="w-20 shrink-0 justify-end pt-2">
                  설명
                </Label>
                <Textarea
                  id="description"
                  value={initialForm.description}
                  onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="설명을 입력하세요"
                  className="min-h-[120px] flex-1 resize-none"
                />
              </div>
              {renderFieldError('description')}
            </div>
          </div>

          <div className="mt-2 flex shrink-0 items-center gap-2">
            {!isCreate && (
              <Button type="button" variant="destructive" onClick={onDelete} disabled={submitting}>
                삭제
              </Button>
            )}
            <div className="flex-1" />
            <Button type="button" variant="outline" onClick={handleCancel} disabled={submitting}>
              취소
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
