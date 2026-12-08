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
import type { DocumentData, IndexGenerateOptions } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts';

type IndexFormat = IndexGenerateOptions['format'];

export type IndexGenerateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

const FORMAT_OPTIONS: readonly { value: IndexFormat; label: string }[] = [
  { value: 'nested', label: '들여쓰기 (Nested)' },
  { value: 'run-in', label: '이어쓰기 (Run-in)' },
];

export const IndexGenerateDialog: React.FC<IndexGenerateDialogProps> = ({
  open,
  onOpenChange,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const prevOpts = pageData?.indexOptions;

  const [title, setTitle] = React.useState(prevOpts?.title ?? '색인');
  const [format, setFormat] = React.useState<IndexFormat>(prevOpts?.format ?? 'nested');
  const [includeSections, setIncludeSections] = React.useState(
    prevOpts?.includeSectionHeadings ?? true,
  );
  const [includeEmptySections, setIncludeEmptySections] = React.useState(
    prevOpts?.includeEmptySections ?? false,
  );

  React.useEffect(() => {
    if (!open) return;
    const latest = pageData?.indexOptions;
    setTitle(latest?.title ?? '색인');
    setFormat(latest?.format ?? 'nested');
    setIncludeSections(latest?.includeSectionHeadings ?? true);
    setIncludeEmptySections(latest?.includeEmptySections ?? false);
  }, [open, pageData?.indexOptions]);

  const handleGenerate = (): void => {
    const latest = pageData?.indexOptions;
    const nextOptions: IndexGenerateOptions = {
      ...(latest ?? {}),
      title: title.trim() || '색인',
      format,
      includeSectionHeadings: includeSections,
      includeEmptySections,
    };
    editManager?.generateIndex(nextOptions);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle>색인 생성</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="space-y-1">
            <Label className="text-xs">색인 제목</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs">표시 형식</Label>
            <Select
              value={format}
              items={FORMAT_OPTIONS}
              onValueChange={(v) => setFormat(v as IndexFormat)}
            >
              <SelectTrigger className="h-8 text-xs">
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

          <div className="flex items-center gap-2 pt-1">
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
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button size="sm" onClick={handleGenerate}>
            색인 생성
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
