import * as React from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { FolderOpen } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useEditorDialog } from '@/contexts/editor-dialog-context';

export const Route = createFileRoute('/editor/')({
  component: EditorIndexPage,
});

function EditorIndexPage(): React.ReactElement {
  const { openOpenPageDialog } = useEditorDialog();

  return (
    <div className="flex h-full items-center justify-center">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-xl">지면 편집기</CardTitle>
          <CardDescription>
            편집할 지면을 열어주세요.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Button variant="outline" size="lg" className="w-full" onClick={openOpenPageDialog}>
            <FolderOpen className="size-4" />
            지면 열기
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}