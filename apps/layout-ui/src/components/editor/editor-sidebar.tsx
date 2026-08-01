import * as React from 'react';
import { cn } from '@/lib/utils';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ArticlePane, type ArticlePaneFilters } from '@/components/editor/article-pane';
import { ImagePane, type ImagePaneFilters } from '@/components/editor/image-pane';
import { AdPane, type AdPaneFilters } from '@/components/editor/ad-pane';
import { PagePatternPane } from '@/components/editor/page-pattern-pane';
import { type LayoutEditorRole } from '@/components/editor/box-role';
import type { DocumentData } from 'layout-element/react';

type EditorSidebarProps = {
  className?: string;
  style?: React.CSSProperties;
  /** LayoutEditor 역할. 'ad'면 광고 탭만 표시한다. */
  role?: LayoutEditorRole;
  /** 지면 데이터의 매체 UID. 패턴 탭에서 사용. */
  mediaUid?: string;
  /** 현재 지면 데이터. 패턴 탭의 ELEMENT 미리보기에 사용된다. */
  documentData?: DocumentData;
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
  regionUid: '',
  isFixed: 'unfixed',
};

const DEFAULT_IMAGE_FILTERS: ImagePaneFilters = {
  pubDate: today(),
  pageNumber: '',
  editionUid: '',
  regionUid: '',
  imageType: 'IMAGE',
  isFixed: 'unfixed',
};

const DEFAULT_AD_FILTERS: AdPaneFilters = {
  pubDate: today(),
  pageNumber: '',
  editionUid: '',
  adRegionUid: '',
  isFixed: 'unfixed',
};

const DEFAULT_LIST_RATIO = 0.5;

export function EditorSidebar({ className, style, role, mediaUid, documentData }: EditorSidebarProps): React.ReactElement {
  const [articleFilters, setArticleFilters] =
    React.useState<ArticlePaneFilters>(DEFAULT_ARTICLE_FILTERS);
  const [articleListRatio, setArticleListRatio] =
    React.useState<number>(DEFAULT_LIST_RATIO);
  const [imageFilters, setImageFilters] =
    React.useState<ImagePaneFilters>(DEFAULT_IMAGE_FILTERS);
  const [imageListRatio, setImageListRatio] =
    React.useState<number>(DEFAULT_LIST_RATIO);
  const [adFilters, setAdFilters] =
    React.useState<AdPaneFilters>(DEFAULT_AD_FILTERS);
  const [adListRatio, setAdListRatio] =
    React.useState<number>(DEFAULT_LIST_RATIO);

  const isAdOnly = role === 'ad';

  return (
    <div
      style={style}
      className={cn('flex h-full shrink-0 flex-col overflow-hidden bg-background', className)}
    >
      <Tabs defaultValue={isAdOnly ? 'ad' : 'article'} className="flex h-full flex-col gap-0">
        <TabsList className="h-auto w-full rounded-none bg-transparent p-0">
          {isAdOnly ? (
            <TabsTrigger
              value="ad"
              className="flex-1 rounded-none border-b border-b-gray-200 bg-gray-50 data-active:border-b-2 data-active:border-b-primary data-active:bg-transparent data-active:shadow-none"
            >
              광고
            </TabsTrigger>
          ) : (
            <>
              <TabsTrigger
                value="article"
                className="flex-1 rounded-none border-b border-b-gray-200 bg-gray-50 data-active:border-b-2 data-active:border-b-primary data-active:bg-transparent data-active:shadow-none"
              >
                기사
              </TabsTrigger>
              <TabsTrigger
                value="image"
                className="flex-1 rounded-none border-b border-b-gray-200 bg-gray-50 data-active:border-b-2 data-active:border-b-primary data-active:bg-transparent data-active:shadow-none"
              >
                화상
              </TabsTrigger>
              <TabsTrigger
                value="pattern"
                className="flex-1 rounded-none border-b border-b-gray-200 bg-gray-50 data-active:border-b-2 data-active:border-b-primary data-active:bg-transparent data-active:shadow-none"
              >
                패턴
              </TabsTrigger>
              <TabsTrigger
                value="ad"
                className="flex-1 rounded-none border-b border-b-gray-200 bg-gray-50 data-active:border-b-2 data-active:border-b-primary data-active:bg-transparent data-active:shadow-none"
              >
                광고
              </TabsTrigger>
            </>
          )}
        </TabsList>
        <div className="flex-1 min-h-0 overflow-hidden">
          {isAdOnly ? (
            <TabsContent value="ad" className="m-0 h-full data-active:block">
              <AdPane
                filters={adFilters}
                onFiltersChange={setAdFilters}
                listRatio={adListRatio}
                onListRatioChange={setAdListRatio}
              />
            </TabsContent>
          ) : (
            <>
              <TabsContent value="article" className="m-0 h-full data-active:block">
                <ArticlePane
                  filters={articleFilters}
                  onFiltersChange={setArticleFilters}
                  listRatio={articleListRatio}
                  onListRatioChange={setArticleListRatio}
                />
              </TabsContent>
              <TabsContent value="image" className="m-0 h-full data-active:block">
                <ImagePane
                  filters={imageFilters}
                  onFiltersChange={setImageFilters}
                  listRatio={imageListRatio}
                  onListRatioChange={setImageListRatio}
                />
              </TabsContent>
              <TabsContent value="pattern" className="m-0 h-full data-active:block">
                <PagePatternPane mediaUid={mediaUid ?? ''} documentData={documentData} />
              </TabsContent>
              <TabsContent value="ad" className="m-0 h-full data-active:block">
                <AdPane
                  filters={adFilters}
                  onFiltersChange={setAdFilters}
                  listRatio={adListRatio}
                  onListRatioChange={setAdListRatio}
                />
              </TabsContent>
            </>
          )}
        </div>
      </Tabs>
    </div>
  );
}