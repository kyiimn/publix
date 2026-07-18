import * as React from 'react';
import { cn } from '@/lib/utils';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ArticlePane, type ArticlePaneFilters } from '@/components/editor/article-pane';

type EditorSidebarProps = {
  className?: string;
  style?: React.CSSProperties;
};

const today = (): string => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

const DEFAULT_ARTICLE_FILTERS: ArticlePaneFilters = {
  pubDate: today(),
  pageNumber: '',
  editionUid: '',
  search: '',
};

const DEFAULT_LIST_RATIO = 0.5;

export function EditorSidebar({ className, style }: EditorSidebarProps): React.ReactElement {
  const [articleFilters, setArticleFilters] =
    React.useState<ArticlePaneFilters>(DEFAULT_ARTICLE_FILTERS);
  const [articleListRatio, setArticleListRatio] =
    React.useState<number>(DEFAULT_LIST_RATIO);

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
        <div className="flex-1 min-h-0 overflow-hidden">
          <TabsContent value="article" className="m-0 h-full data-active:block">
            <ArticlePane
              filters={articleFilters}
              onFiltersChange={setArticleFilters}
              listRatio={articleListRatio}
              onListRatioChange={setArticleListRatio}
            />
          </TabsContent>
          <TabsContent value="image" className="m-0 hidden p-3 text-sm text-muted-foreground data-active:block">
            화상 영역
          </TabsContent>
          <TabsContent value="cut" className="m-0 hidden p-3 text-sm text-muted-foreground data-active:block">
            컷 영역
          </TabsContent>
          <TabsContent value="ad" className="m-0 hidden p-3 text-sm text-muted-foreground data-active:block">
            광고 영역
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}