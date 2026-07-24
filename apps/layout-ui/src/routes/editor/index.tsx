import * as React from 'react';

import { createFileRoute } from '@tanstack/react-router';
import { LayoutEditor } from '@/components/editor/layout-editor';
import type { DocumentData } from 'layout-element/react';

export const Route = createFileRoute('/editor/')({
  component: EditorPage,
});

const DEFAULT_DEV_DOCUMENT: DocumentData = {
  width: 391,
  height: 545,
  paddingTop: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  paddingRight: 10,
  columns: [
    57.66666666666666,
    57.66666666666666,
    57.66666666666666,
    57.66666666666666,
    57.66666666666666,
    57.66666666666666,
  ],
  gap: 5,
  paragraphStyle: {
    lineGap: 1.25,
    textAlign: 'justify',
    verticalAlign: 'top',
  },
  textStyle: {
    fontFamily: '신문명조',
    color: '검정',
    fontSize: 4,
    fontWeight: 400,
    fontStyle: 'normal',
    letterSpacing: -0.1,
    widthRatio: 0.8,
    spaceRatio: 0.25,
  },
  children: [],
};

function EditorPage(): React.ReactElement {
  const [documentData, setDocumentData] = React.useState<DocumentData>(DEFAULT_DEV_DOCUMENT);

  React.useEffect(() => {
    console.log(documentData);
  }, [documentData]);

  return (
    <LayoutEditor
      initialDocumentData={DEFAULT_DEV_DOCUMENT}
      onDocumentDataChange={setDocumentData}
    />
  );
}