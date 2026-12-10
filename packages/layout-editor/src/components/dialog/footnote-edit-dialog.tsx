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
  /** 노트 종류 — 'footnote'(기본)는 각주 레지스트리, 'endnote'는 미주 레지스트리를 조회·커밋한다 */
  noteKind?: 'footnote' | 'endnote';
};

export const FootnoteEditDialog: React.FC<FootnoteEditDialogProps> = ({
  footnoteId,
  onOpenChange,
  pageData,
  noteKind = 'footnote',
}) => {
  const editManager = useEditManagerContext();
  const isEndnote = noteKind === 'endnote';
  const noteRegistry = isEndnote ? pageData?.endnotes : pageData?.footnotes;
  const note = React.useMemo(() => {
    if (!footnoteId) return undefined;
    const fromManager = isEndnote
      ? (typeof editManager?.readEndnote === 'function' ? editManager.readEndnote(footnoteId) : undefined)
      : (typeof editManager?.readFootnote === 'function' ? editManager.readFootnote(footnoteId) : undefined);
    if (fromManager !== undefined) return fromManager;
    return noteRegistry?.find((f) => f.id === footnoteId);
  }, [footnoteId, isEndnote, editManager, noteRegistry]);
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
    if (isEndnote) {
      editManager?.updateEndnoteContent(footnoteId, spliced.content, spliced.paragraphs);
    } else {
      editManager?.updateFootnoteContent(footnoteId, spliced.content, spliced.paragraphs);
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={footnoteId !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{isEndnote ? '미주 본문 편집' : '각주 본문 편집'}</DialogTitle>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <Label htmlFor="footnote-body-input" className="text-xs">
            {isEndnote ? '미주 내용' : '각주 내용'}
          </Label>
          <Textarea
            id="footnote-body-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            placeholder={isEndnote ? '미주 설명을 입력하세요' : '각주 설명을 입력하세요'}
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
