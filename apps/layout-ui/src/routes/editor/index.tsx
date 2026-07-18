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
    fontFamily: '',
    color: '',
    fontSize: 4,
    fontWeight: 400,
    fontStyle: 'normal',
    letterSpacing: -0.1,
    widthRatio: 0.8,
    spaceRatio: 0.25,
  },
  children: [],
};

const DEFAULT_PADDING_TOP = 10;
const DEFAULT_PADDING_BOTTOM = 10;
const DEFAULT_PADDING_LEFT = 10;
const DEFAULT_PADDING_RIGHT = 10;

function EditorPage(): React.ReactElement {
  const [documentData, setDocumentData] =
    React.useState<DocumentData | null>(DEFAULT_DEV_DOCUMENT);

  return (
    <LayoutEditor
      documentData={documentData}
      onDocumentDataChange={setDocumentData}
      width={documentData?.width}
      height={documentData?.height}
      paddingTop={DEFAULT_PADDING_TOP}
      paddingBottom={DEFAULT_PADDING_BOTTOM}
      paddingLeft={DEFAULT_PADDING_LEFT}
      paddingRight={DEFAULT_PADDING_RIGHT}
    />
  );
}