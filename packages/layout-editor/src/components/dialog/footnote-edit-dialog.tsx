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
import { inlineToPlain, spliceNoteContent, type DocumentData } from 'layout-element';
import { useEditManagerContext } from '../../contexts';

export type FootnoteEditDialogProps = {
  footnoteId: string | null;
  onOpenChange: (open: boolean) => void;
  pageData?: DocumentData;
  /** 노트 종류 — 'footnote'(기본)는 각주 레지스트리, 'endnote'는 미주 레지스트리를 조회·커밋한다 */
  noteKind?: 'footnote' | 'endnote';
  /**
   * 생성 대기(삽입 진입) — 다이얼로그를 열 때는 노트를 만들지 않고, 적용 버튼에서만
   * 이 위치에 참조 토큰과 본문을 생성한다. `null`이면 기존 노트 편집.
   */
  createTarget?: { frameId?: string; offset?: number } | null;
  /** 적용/취소 종료 보고 — 생성 여부를 호출자(포커스 커서 보정)에 알린다. */
  onClose?: (result: { created: boolean }) => void;
};

export const FootnoteEditDialog: React.FC<FootnoteEditDialogProps> = ({
  footnoteId,
  onOpenChange,
  pageData,
  noteKind = 'footnote',
  createTarget = null,
  onClose,
}) => {
  const editManager = useEditManagerContext();
  const isEndnote = noteKind === 'endnote';
  const isCreate = footnoteId === null && createTarget !== null;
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
    if (footnoteId === null || !note) {
      setText('');
      return;
    }
    setText(inlineToPlain(note.content).text);
  }, [footnoteId, note]);

  const handleSave = (): void => {
    if (isCreate) {
      const target =
        createTarget?.frameId !== undefined && createTarget?.offset !== undefined
          ? { frameId: createTarget.frameId, offset: createTarget.offset }
          : undefined;
      const inserted = isEndnote
        ? editManager?.insertEndnote(text, target)
        : editManager?.insertFootnote(text, target);
      if (!inserted) return;
      onClose?.({ created: true });
      onOpenChange(false);
      return;
    }
    if (!footnoteId || !note) {
      onClose?.({ created: false });
      onOpenChange(false);
      return;
    }
    const spliced = spliceNoteContent(note, text);
    if (spliced === null) {
      onClose?.({ created: false });
      onOpenChange(false); // 무변경 — 입력 content 배열 원본 유지
      return;
    }
    if (isEndnote) {
      editManager?.updateEndnoteContent(footnoteId, spliced.content, spliced.paragraphs);
    } else {
      editManager?.updateFootnoteContent(footnoteId, spliced.content, spliced.paragraphs);
    }
    onClose?.({ created: false });
    onOpenChange(false);
  };

  const handleCancel = (): void => {
    onClose?.({ created: false });
    onOpenChange(false);
  };

  return (
    <Dialog
      open={footnoteId !== null || isCreate}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          handleCancel();
        } else {
          onOpenChange(true);
        }
      }}
    >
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
          <Button variant="outline" size="sm" onClick={handleCancel}>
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
