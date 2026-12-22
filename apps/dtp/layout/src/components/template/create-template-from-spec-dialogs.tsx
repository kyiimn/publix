import * as React from 'react';
import type { DocumentSpec } from '@publix/layout-editor';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { buildDocumentDataFromSpec } from '@/lib/document-spec';
import { PaperSpecDialog } from './paper-spec-dialog';
import {
  SaveAsTemplateDialog,
  type SaveAsTemplateScope,
  type SaveAsTemplateTitleOption,
} from './save-as-template-dialog';

type CreateTemplateFromSpecDialogsProps = {
  specOpen: boolean;
  onSpecOpenChange: (open: boolean) => void;
  titleUid: string;
  initialName?: string;
  defaultScope?: SaveAsTemplateScope;
  titleOptions?: readonly SaveAsTemplateTitleOption[];
  defaultTitleUid?: string;
  createdActions?: (template: DocumentTemplateResponse) => React.ReactNode;
  onCreated: (template: DocumentTemplateResponse) => void;
};

/**
 * Host-side paper-spec → document-template creation flow.
 *
 * Opens the shared `DocumentSpecDialog` (preset, width/height, margins, bleed,
 * columns, styles, preview), converts the confirmed spec into an opaque
 * `DocumentData` seed, then saves it as a `DocumentTemplate`.
 *
 * @param props - Dialog state, title scope, and created-template callback.
 * @returns The stacked spec and template-save dialog elements.
 * @throws This component does not throw; request errors are rendered inline.
 */
export const CreateTemplateFromSpecDialogs = ({
  specOpen,
  onSpecOpenChange,
  titleUid,
  initialName,
  defaultScope,
  titleOptions,
  defaultTitleUid,
  createdActions,
  onCreated,
}: CreateTemplateFromSpecDialogsProps): React.ReactElement => {
  const [pendingData, setPendingData] = React.useState<Record<string, unknown> | null>(null);
  const [saveOpen, setSaveOpen] = React.useState(false);

  const handleSpecSubmit = React.useCallback(
    (spec: DocumentSpec): void => {
      setPendingData(buildDocumentDataFromSpec(spec));
      onSpecOpenChange(false);
      setSaveOpen(true);
    },
    [onSpecOpenChange],
  );

  const handleSaveOpenChange = React.useCallback((open: boolean): void => {
    setSaveOpen(open);
    if (!open) setPendingData(null);
  }, []);

  const handleCreated = React.useCallback(
    (template: DocumentTemplateResponse): void => {
      onCreated(template);
      setPendingData(null);
    },
    [onCreated],
  );

  return (
    <>
      <PaperSpecDialog
        open={specOpen}
        onOpenChange={onSpecOpenChange}
        onSubmit={handleSpecSubmit}
      />
      <SaveAsTemplateDialog
        open={saveOpen}
        onOpenChange={handleSaveOpenChange}
        data={pendingData}
        titleUid={titleUid}
        initialName={initialName ?? '기본 용지 규격'}
        closeOnSuccess={createdActions === undefined}
        dialogTitle="용지 규격으로 템플릿 만들기"
        dialogDescription="설정한 용지 규격·여백·도련·단·서식을 문서 템플릿으로 저장합니다."
        onCreated={handleCreated}
        {...(defaultScope !== undefined && { defaultScope })}
        {...(titleOptions !== undefined && { titleOptions })}
        {...(defaultTitleUid !== undefined && { defaultTitleUid })}
        {...(createdActions !== undefined && { createdActions })}
      />
    </>
  );
};
