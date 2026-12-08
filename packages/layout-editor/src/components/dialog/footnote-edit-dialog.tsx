import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Textarea,
} from '@publix/ui';
import type { DocumentData } from 'layout-element/react';
import { inlineToPlain, spliceNoteContent } from 'layout-element';
import { useEditManagerContext } from '../../contexts';

export type FootnoteEditDialogProps = {
  footnoteId: string | null;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
};

export const FootnoteEditDialog: React.FC<FootnoteEditDialogProps> = ({
  footnoteId,
  onOpenChange,
  pageData,
}) => {
  const editManager = useEditManagerContext();
  const note = React.useMemo(
    () => (footnoteId ? pageData?.footnotes?.find((f) => f.id === footnoteId) : undefined),
    [footnoteId, pageData?.footnotes],
  );
  const [text, setText] = React.useState('');

  React.useEffect(() => {
    if (!footnoteId) return;
    if (!note) {
      setText('');
      return;
    }
    setText(inlineToPlain(note.content).text);
  }, [footnoteId, note]);

  const handleSave = (): void => {
    if (!footnoteId || !note) return;
    const spliced = spliceNoteContent(note, text);
    if (spliced === null) {
      onOpenChange(false); // 무변경 — 입력 content 배열 원본 유지
      return;
    }
    editManager?.updateFootnoteContent(footnoteId, spliced.content, spliced.paragraphs);
    onOpenChange(false);
  };

  return (
    <Dialog open={footnoteId !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>각주 본문 편집</DialogTitle>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <Label htmlFor="footnote-body-input" className="text-xs">
            각주 내용
          </Label>
          <Textarea
            id="footnote-body-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            placeholder="각주 설명을 입력하세요"
            autoFocus
          />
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
