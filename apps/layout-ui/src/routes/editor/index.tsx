import * as React from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { FilePlus2, FolderOpen } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useWorkspace } from '@/contexts/workspace-context';
import { useEditorDialog } from '@/contexts/editor-dialog-context';
import { createLogger } from '@paper-gen/core';

const logger = createLogger('EditorIndex');

export const Route = createFileRoute('/editor/')({
  component: EditorIndexPage,
});

function EditorIndexPage(): React.ReactElement {
  const { mediaUid, medias, pubDate } = useWorkspace();
  const { openNewPageDialog, openOpenPageDialog, submitting } = useEditorDialog();

  const currentMedia = React.useMemo(
    () => medias.find((m) => m.uid === mediaUid),
    [medias, mediaUid],
  );

  logger.debug('editor index', { mediaUid, pubDate });

  return (
    <div className="flex h-full items-center justify-center">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-xl">지면 편집기</CardTitle>
          <CardDescription>
            편집할 지면을 열어주세요.
            {currentMedia ? (
              <span className="mt-1 block text-xs text-muted-foreground">
                {currentMedia.name} · {pubDate || '게재일 미선택'}
              </span>
            ) : null}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Button size="lg" className="w-full" onClick={openNewPageDialog} disabled={submitting}>
            <FilePlus2 className="size-4" />
            새 지면 만들기
          </Button>
          <Button variant="outline" size="lg" className="w-full" onClick={openOpenPageDialog}>
            <FolderOpen className="size-4" />
            지면 열기
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}