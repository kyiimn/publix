import * as React from 'react';
import type { DocumentSpec } from '@publix/layout-editor';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { buildDocumentDataFromSpec } from '@/lib/document-spec';
import { PaperSpecDialog } from './paper-spec-dialog';
import { PaperSpecPreview } from './paper-spec-preview';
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
  onCreated: (template: DocumentTemplateResponse) => void;
  onOpenTemplateEditor?: (template: DocumentTemplateResponse) => void;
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
  onCreated,
  onOpenTemplateEditor,
}: CreateTemplateFromSpecDialogsProps): React.ReactElement => {
  const [pendingSpec, setPendingSpec] = React.useState<DocumentSpec | null>(null);
  const [pendingData, setPendingData] = React.useState<Record<string, unknown> | null>(null);
  const [saveOpen, setSaveOpen] = React.useState(false);
  const specSubmittedRef = React.useRef(false);

  const handleSpecSubmit = React.useCallback(
    (spec: DocumentSpec): void => {
      specSubmittedRef.current = true;
      setPendingSpec(spec);
      setPendingData(buildDocumentDataFromSpec(spec));
      onSpecOpenChange(false);
      setSaveOpen(true);
    },
    [onSpecOpenChange],
  );

  const handleSpecOpenChange = React.useCallback(
    (open: boolean): void => {
      if (!open && !specSubmittedRef.current) {
        setPendingSpec(null);
        setPendingData(null);
      }
      specSubmittedRef.current = false;
      onSpecOpenChange(open);
    },
    [onSpecOpenChange],
  );

  const handleBack = React.useCallback((): void => {
    setSaveOpen(false);
    onSpecOpenChange(true);
  }, [onSpecOpenChange]);

  const handleSaveOpenChange = React.useCallback((open: boolean): void => {
    setSaveOpen(open);
    if (!open) {
      setPendingSpec(null);
      setPendingData(null);
    }
  }, []);

  const handleCreated = React.useCallback(
    (template: DocumentTemplateResponse): void => {
      onCreated(template);
      onOpenTemplateEditor?.(template);
      setPendingData(null);
    },
    [onCreated, onOpenTemplateEditor],
  );

  return (
    <>
      <PaperSpecDialog
        open={specOpen}
        onOpenChange={handleSpecOpenChange}
        initialSpec={pendingSpec}
        onSubmit={handleSpecSubmit}
      />
      <SaveAsTemplateDialog
        open={saveOpen}
        onOpenChange={handleSaveOpenChange}
        data={pendingData}
        titleUid={titleUid}
        initialName={initialName ?? '기본 용지 규격'}
        closeOnSuccess
        submitLabel="만들기"
        submittingLabel="만드는 중..."
        dialogTitle="용지 규격으로 템플릿 만들기"
        dialogDescription="설정한 용지 규격·여백·도련·단·서식을 문서 템플릿으로 저장합니다."
        preview={pendingSpec === null ? undefined : <PaperSpecPreview spec={pendingSpec} compact />}
        onBack={handleBack}
        onCreated={handleCreated}
        {...(defaultScope !== undefined && { defaultScope })}
        {...(titleOptions !== undefined && { titleOptions })}
        {...(defaultTitleUid !== undefined && { defaultTitleUid })}
      />
    </>
  );
};
