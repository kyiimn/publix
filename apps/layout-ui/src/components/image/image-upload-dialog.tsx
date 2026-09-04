import * as React from 'react';
import { FileIcon, UploadIcon } from 'lucide-react';
import type { EditionResponse, SectionResponse, RegionResponse, ImageResponse } from '@paper-gen/dto';
import { ACCEPTED_IMAGE_EXTENSIONS } from '@paper-gen/core';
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
import { useSelectDefault } from '@/hooks/use-select-default';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { IMAGE_TYPE_OPTIONS } from '@/components/media';
import { Separator } from '@/components/ui/separator';
import type { ImageFormData } from './types';

type ImageUploadDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'create' | 'edit';
  mediaUid: string;
  editions: EditionResponse[];
  sections: SectionResponse[];
  regions: RegionResponse[];
  image: ImageResponse | null;
  form: ImageFormData;
  setForm: React.Dispatch<React.SetStateAction<ImageFormData>>;
  onSubmit: (data: ImageFormData, file: File | null) => Promise<void>;
  onCancel: () => void;
  onDelete: () => void;
  submitting: boolean;
  formError: string | null;
  fieldErrors: Record<string, string[]>;
};

const getSelectLabel = <T extends { uid: string; name: string }>(
  items: T[],
  value: string,
  placeholder: string,
): string => {
  if (!value) return placeholder;
  return items.find((item) => item.uid === value)?.name ?? placeholder;
};

export const ImageUploadDialog = ({
  open,
  onOpenChange,
  mode,
  editions,
  sections,
  regions,
  image,
  form: initialForm,
  setForm,
  onSubmit,
  onCancel,
  onDelete,
  submitting,
  formError,
  fieldErrors,
}: ImageUploadDialogProps): React.ReactElement => {
  const isCreate = mode === 'create';
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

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

  const renderFieldError = (key: keyof ImageFormData): React.ReactNode => {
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
  const setSectionUid = React.useCallback((value: React.SetStateAction<string>) => {
    setForm((prev) => ({ ...prev, sectionUid: typeof value === 'function' ? value(prev.sectionUid) : value }));
  }, []);
  const setEditionUid = React.useCallback((value: React.SetStateAction<string>) => {
    setForm((prev) => ({ ...prev, editionUid: typeof value === 'function' ? value(prev.editionUid) : value }));
  }, []);
  useSelectDefault(initialForm.sectionUid, setSectionUid, sections.map((s) => ({ value: s.uid })));
  useSelectDefault(initialForm.editionUid, setEditionUid, editions.map((e) => ({ value: e.uid })));

  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(v, eventDetails) => {
        const isImplicitClose = eventDetails.reason === 'escape-key' || eventDetails.reason === 'outside-press';
        if (!v && isImplicitClose) {
          return;
        }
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
          <DialogTitle>{isCreate ? '이미지 추가' : '이미지 수정'}</DialogTitle>
          <DialogDescription className="sr-only">
            {isCreate ? '새 이미지를 업로드합니다.' : '이미지 메타데이터를 수정합니다.'}
          </DialogDescription>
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
                      accept={ACCEPTED_IMAGE_EXTENSIONS}
                      onChange={handleFileSelect}
                    />
                  </>
                )}
              </div>
            </div>
          )}

          <div className="mb-2 grid shrink-0 grid-cols-2 gap-2">
            {!isCreate && image && (
              <div className="col-span-2 grid gap-1">
                <div className="flex items-center gap-2">
                  <Label htmlFor="uid" className="w-20 shrink-0 justify-end">UID</Label>
                  <Input id="uid" value={image.uid} disabled className="flex-1" />
                </div>
              </div>
            )}

            {!isCreate && image && <Separator className="col-span-2" />}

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
                  className="min-h-30 flex-1 resize-none"
                />
              </div>
              {renderFieldError('description')}
            </div>

            <Separator className="col-span-2" />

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
                  onValueChange={(v) => setSectionUid(v ?? '')}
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
                  지역
                </Label>
                <Select
                  value={initialForm.regionUid}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, regionUid: v ?? '' }))}
                >
                  <SelectTrigger id="regionUid" className="flex-1">
                    <SelectValue placeholder="지역을 선택하세요">
                      {initialForm.regionUid
                        ? (regions.find((r) => r.uid === initialForm.regionUid)?.name ?? '지역을 선택하세요')
                        : '지역을 선택하세요'}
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

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="imageType" className="w-20 shrink-0 justify-end">
                  구분 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={initialForm.imageType}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, imageType: v as ImageFormData['imageType'] }))}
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

            <div className="grid gap-1 pl-14">
              <div className="flex flex-1 flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <Label htmlFor="isFixed" className="shrink-0">고정</Label>
                  <Switch
                    id="isFixed"
                    checked={initialForm.isFixed}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, isFixed: checked === true }))
                    }
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor="skipPathExtraction" className="shrink-0">Path 제외</Label>
                  <Switch
                    id="skipPathExtraction"
                    checked={initialForm.skipPathExtraction}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, skipPathExtraction: checked === true }))
                    }
                  />
                </div>
              </div>
              {renderFieldError('isFixed')}
              {renderFieldError('skipPathExtraction')}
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
