import * as React from 'react';
import { cn } from '@/lib/utils';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

type EditorSidebarProps = {
  className?: string;
  style?: React.CSSProperties;
};

export function EditorSidebar({ className, style }: EditorSidebarProps): React.ReactElement {
  return (
    <div
      style={style}
      className={cn('flex h-full shrink-0 flex-col overflow-hidden bg-background', className)}
    >
      <Tabs defaultValue="article" className="flex h-full flex-col gap-0">
        <TabsList className="h-auto w-full rounded-none bg-transparent p-0">
          <TabsTrigger
            value="article"
            className="flex-1 rounded-none border-b-2 border-transparent data-active:border-b-primary data-active:bg-transparent data-active:shadow-none"
          >
            기사
          </TabsTrigger>
          <TabsTrigger
            value="image"
            className="flex-1 rounded-none border-b-2 border-transparent data-active:border-b-primary data-active:bg-transparent data-active:shadow-none"
          >
            화상
          </TabsTrigger>
          <TabsTrigger
            value="cut"
            className="flex-1 rounded-none border-b-2 border-transparent data-active:border-b-primary data-active:bg-transparent data-active:shadow-none"
          >
            컷
          </TabsTrigger>
          <TabsTrigger
            value="ad"
            className="flex-1 rounded-none border-b-2 border-transparent data-active:border-b-primary data-active:bg-transparent data-active:shadow-none"
          >
            광고
          </TabsTrigger>
        </TabsList>
        <div className="flex-1 min-h-0 overflow-auto">
          <TabsContent value="article" className="m-0 p-3 text-sm text-muted-foreground">
            기사 영역
          </TabsContent>
          <TabsContent value="image" className="m-0 p-3 text-sm text-muted-foreground">
            화상 영역
          </TabsContent>
          <TabsContent value="cut" className="m-0 p-3 text-sm text-muted-foreground">
            컷 영역
          </TabsContent>
          <TabsContent value="ad" className="m-0 p-3 text-sm text-muted-foreground">
            광고 영역
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}