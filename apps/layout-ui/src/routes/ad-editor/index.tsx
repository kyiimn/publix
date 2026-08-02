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
import { useAdEditorDialog } from '@/contexts/ad-editor-dialog-context';

export const Route = createFileRoute('/ad-editor/')({
  component: AdEditorIndexPage,
});

function AdEditorIndexPage(): React.ReactElement {
  const { openOpenPageDialog } = useAdEditorDialog();

  return (
    <div className="flex h-full items-center justify-center">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-xl">광고 편집기</CardTitle>
          <CardDescription>
            편집할 광고 지면을 열어주세요.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Button variant="outline" size="lg" className="w-full" onClick={openOpenPageDialog}>
            <FolderOpen className="size-4" />
            광고 지면 열기
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}