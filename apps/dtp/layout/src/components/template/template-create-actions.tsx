import * as React from 'react';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { Button } from '@publix/ui';
import { Plus } from 'lucide-react';
import { CreateTemplateFromSpecDialogs } from './create-template-from-spec-dialogs';
import { CreateTemplateFromDocumentDialog } from './create-template-from-document-dialog';
import type { SaveAsTemplateTitleOption } from './save-as-template-dialog';

export type TemplateCreateActionsProps = {
  titles: readonly SaveAsTemplateTitleOption[];
  onCreated: (template: DocumentTemplateResponse) => void;
  onOpenTemplateEditor: (template: DocumentTemplateResponse) => void;
};

/**
 * Toolbar entry points for creating a document template from a paper spec or
 * from an existing document, then opening the template editor.
 *
 * @param props - Title options, refresh callback, and editor navigation callback.
 * @returns The creation action buttons and their dialogs.
 * @throws This component does not throw; request errors are rendered inline.
 *
 * @example
 * ```tsx
 * <TemplateCreateActions
 *   titles={titleOptions}
 *   onCreated={() => void refreshData()}
 *   onOpenTemplateEditor={openTemplateEditor}
 * />
 * ```
 */
export const TemplateCreateActions = ({
  titles,
  onCreated,
  onOpenTemplateEditor,
}: TemplateCreateActionsProps): React.ReactElement => {
  const [specOpen, setSpecOpen] = React.useState(false);
  const [fromDocumentOpen, setFromDocumentOpen] = React.useState(false);

  return (
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => setSpecOpen(true)}>
        <Plus />
        새 템플릿 — 용지 규격
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={() => setFromDocumentOpen(true)}>
        <Plus />
        새 템플릿 — 기존 문서에서
      </Button>
      <CreateTemplateFromSpecDialogs
        specOpen={specOpen}
        onSpecOpenChange={setSpecOpen}
        titleUid=""
        defaultScope="company"
        titleOptions={titles}
        onCreated={onCreated}
        createdActions={(template) => (
          <Button size="sm" variant="outline" onClick={() => onOpenTemplateEditor(template)}>
            작성 화면에서 열기
          </Button>
        )}
      />
      <CreateTemplateFromDocumentDialog
        open={fromDocumentOpen}
        onOpenChange={setFromDocumentOpen}
        titles={titles}
        onCreated={onCreated}
        onOpenTemplateEditor={onOpenTemplateEditor}
      />
    </div>
  );
};
