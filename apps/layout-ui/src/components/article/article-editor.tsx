import * as React from 'react';
import type {
  EditionResponse,
  SectionResponse,
  RegionResponse,
  DeptResponse,
  ArticleResponse,
} from '@paper-gen/dto';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DatePicker } from '@/components/ui/date-picker';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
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

export type ArticleFormData = {
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid: string;
  deptUid: string;
  page: number;
  title: string;
  byline: string;
  content: string;
  isFixed: boolean;
};

export type ArticleEditorProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'create' | 'edit';
  article: ArticleResponse | null;
  form: ArticleFormData;
  setForm: React.Dispatch<React.SetStateAction<ArticleFormData>> | ((value: React.SetStateAction<ArticleFormData>) => void);
  editions: EditionResponse[];
  sections: SectionResponse[];
  regions: RegionResponse[];
  depts: DeptResponse[];
  optionsLoading: boolean;
  submitting: boolean;
  fieldErrors: Record<string, string[]>;
  formError: string | null;
  onSubmit: (event: React.FormEvent) => void;
  onCancel: () => void;
  onDelete: () => void;
};

const getSelectLabel = <T extends { uid: string; name: string }>(
  items: T[],
  value: string,
  placeholder: string,
): string => {
  if (!value) return placeholder;
  return items.find((item) => item.uid === value)?.name ?? placeholder;
};

export function ArticleEditor({
  open,
  onOpenChange,
  mode,
  article,
  form,
  setForm,
  editions,
  sections,
  regions,
  depts,
  optionsLoading,
  submitting,
  fieldErrors,
  formError,
  onSubmit,
  onCancel,
  onDelete,
}: ArticleEditorProps): React.ReactElement {
  const isEdit = mode === 'edit';

  const renderFieldError = (key: keyof ArticleFormData): React.ReactNode => {
    const errors = fieldErrors[key];
    if (!errors || errors.length === 0) return null;
    return <p className="text-sm text-destructive">{errors.join(', ')}</p>;
  };
  const setDeptUid = React.useCallback((value: React.SetStateAction<string>) => {
    setForm((prev) => ({ ...prev, deptUid: typeof value === 'function' ? value(prev.deptUid) : value }));
  }, []);
  const setSectionUid = React.useCallback((value: React.SetStateAction<string>) => {
    setForm((prev) => ({ ...prev, sectionUid: typeof value === 'function' ? value(prev.sectionUid) : value }));
  }, []);
  const setEditionUid = React.useCallback((value: React.SetStateAction<string>) => {
    setForm((prev) => ({ ...prev, editionUid: typeof value === 'function' ? value(prev.editionUid) : value }));
  }, []);
  useSelectDefault(form.deptUid, setDeptUid, depts.map((d) => ({ value: d.uid })));
  useSelectDefault(form.sectionUid, setSectionUid, sections.map((s) => ({ value: s.uid })));
  useSelectDefault(form.editionUid, setEditionUid, editions.map((e) => ({ value: e.uid })));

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
          void onCancel();
        }
      }}
    >
      <DialogContent
        className="flex h-[90vh] max-w-[calc(100%-2rem)] flex-col gap-2 p-4 sm:max-w-3xl"
        showCloseButton={false}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{isEdit ? '기사 수정' : '기사 추가'}</DialogTitle>
          <DialogDescription className="sr-only">
            {isEdit ? '기사를 수정합니다.' : '새 기사를 작성합니다.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {formError && (
            <div className="mb-2 shrink-0 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {formError}
            </div>
          )}

          <div className="mb-2 grid shrink-0 grid-cols-2 gap-2">
            {isEdit && article && (
              <div className="col-span-2 grid gap-1">
                <div className="flex items-center gap-2">
                  <Label htmlFor="uid" className="w-20 shrink-0 justify-end">UID</Label>
                  <Input id="uid" value={article.uid} disabled className="flex-1" />
                </div>
              </div>
            )}

            {/* 행 1: 게재일 | 부서 */}
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="pubDate" className="w-20 shrink-0 justify-end">
                  게재일 <span className="text-destructive">*</span>
                </Label>
                <div className="flex-1">
                  <DatePicker
                    id="pubDate"
                    value={form.pubDate}
                    onChange={(v) => setForm((prev) => ({ ...prev, pubDate: v }))}
                    placeholder="게재일을 선택하세요"
                  />
                </div>
              </div>
              {renderFieldError('pubDate')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="deptUid" className="w-20 shrink-0 justify-end">
                  부서 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={form.deptUid}
                  onValueChange={(v) => setDeptUid(v ?? '')}
                >
                  <SelectTrigger id="deptUid" className="flex-1">
                    <SelectValue placeholder="부서를 선택하세요">
                      {getSelectLabel(depts, form.deptUid, '부서를 선택하세요')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {depts.map((dept) => (
                      <SelectItem key={dept.uid} value={dept.uid}>
                        {dept.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {renderFieldError('deptUid')}
            </div>

            {/* 행 2: 섹션 | 면 */}
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="sectionUid" className="w-20 shrink-0 justify-end">
                  섹션 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={form.sectionUid}
                  onValueChange={(v) => setSectionUid(v ?? '')}
                >
                  <SelectTrigger id="sectionUid" className="flex-1">
                    <SelectValue placeholder="섹션을 선택하세요">
                      {getSelectLabel(sections, form.sectionUid, '섹션을 선택하세요')}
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
                  value={form.page}
                  onChange={(e) => setForm((prev) => ({ ...prev, page: Number(e.target.value) }))}
                  className="flex-1"
                />
              </div>
              {renderFieldError('page')}
            </div>

            {/* 행 3: 판 | 지역 */}
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="editionUid" className="w-20 shrink-0 justify-end">
                  판 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={form.editionUid}
                  onValueChange={(v) => setEditionUid(v ?? '')}
                >
                  <SelectTrigger id="editionUid" className="flex-1">
                    <SelectValue placeholder="판을 선택하세요">
                      {getSelectLabel(editions, form.editionUid, '판을 선택하세요')}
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
                  value={form.regionUid}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, regionUid: v ?? '' }))}
                >
                  <SelectTrigger id="regionUid" className="flex-1">
                    <SelectValue placeholder="지역을 선택하세요">
                      {getSelectLabel(regions, form.regionUid, '지역을 선택하세요')}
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

            {/* 행 4: 제목 (전체 너비) */}
            <div className="col-span-2 grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="title" className="w-20 shrink-0 justify-end">
                  제목 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="title"
                  value={form.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="제목을 입력하세요"
                  className="flex-1"
                />
              </div>
              {renderFieldError('title')}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-1">
            <Textarea
              id="content"
              value={form.content}
              onChange={(e) => setForm((prev) => ({ ...prev, content: e.target.value }))}
              placeholder="기사 본문을 입력하세요"
              className="min-h-0 flex-1 resize-none"
            />
            {renderFieldError('content')}
          </div>

          <div className="mt-2 flex shrink-0 items-center gap-4">
            <div className="flex flex-1 items-center gap-2">
              <Label htmlFor="byline" className="w-20 shrink-0 justify-end">
                바이라인
              </Label>
              <Input
                id="byline"
                value={form.byline}
                onChange={(e) => setForm((prev) => ({ ...prev, byline: e.target.value }))}
                placeholder="바이라인을 입력하세요"
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id="isFixed"
                checked={form.isFixed}
                onCheckedChange={(checked) =>
                  setForm((prev) => ({ ...prev, isFixed: checked === true }))
                }
              />
              <Label htmlFor="isFixed">고정</Label>
            </div>
          </div>
          {renderFieldError('byline')}

          <div className="mt-2 flex shrink-0 items-center gap-2">
            {isEdit && (
              <Button type="button" variant="destructive" onClick={onDelete} disabled={submitting}>
                삭제
              </Button>
            )}
            <div className="flex-1" />
            <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
              취소
            </Button>
            <Button type="submit" disabled={submitting || optionsLoading}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
