import * as React from 'react';
import { cn } from '@/lib/utils';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ArticlePane, type ArticlePaneFilters } from '@/components/editor/article-pane';
import { ImagePane, type ImagePaneFilters } from '@/components/editor/image-pane';
import { AdPane, type AdPaneFilters } from '@/components/editor/ad-pane';
import { PagePatternPane } from '@/components/editor/page-pattern-pane';
import { type LayoutEditorRole } from '@/components/editor/box-role';
import type { DocumentData } from 'layout-element/react';
import {
  SidebarResizer,
  SIDEBAR_TRANSITION_MS,
} from '@/components/editor/sidebar-resizer';

/** 지면 정보에서 패널 검색조건 기본값으로 전달할 항목. */
export type PageInfo = {
  /** 매체 UID */
  mediaUid?: string;
  /** 게재일 (YYYYMMDD) */
  pubDate?: string;
  /** 면 번호 */
  page?: number;
  /** 판 UID */
  editionUid?: string;
  /** 지역 UID */
  regionUid?: string;
  /** 광고지역 UID */
  adRegionUid?: string;
};

type EditorSidebarProps = {
  className?: string;
  /** LayoutEditor 역할. 'ad'면 광고 탭만 표시한다. */
  role?: LayoutEditorRole;
  /** 지면 데이터의 매체 UID. 패턴 탭에서 사용. */
  mediaUid?: string;
  /** 현재 지면 데이터. 패턴 탭의 ELEMENT 미리보기에 사용된다. */
  documentData?: DocumentData;
  /** 현재 지면 정보. 각 패널의 검색조건 기본값으로 사용. */
  pageInfo?: PageInfo;
  /** Whether the sidebar is currently open. Controlled by the parent. */
  open: boolean;
  /**
   * Ref to the layout-editor root element. Used to compute the available width
   * during a resize drag (`rootRect.right - clientX`).
   */
  rootRef: React.RefObject<HTMLElement | null>;
};

const SIDEBAR_DEFAULT_WIDTH = 360;
const SIDEBAR_MIN_WIDTH = 320;
const SIDEBAR_MAX_WIDTH = 560;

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

/** Override defaults with pageInfo values when present and non-empty. */
const buildDefaultFilters = <T extends Record<string, unknown>>(
  defaults: T,
  pageInfo: PageInfo | undefined,
  fieldMap: { [K in keyof T]?: keyof PageInfo },
): T => {
  if (!pageInfo) return defaults;
  const result = { ...defaults };
  for (const [filterKey, pageInfoKey] of Object.entries(fieldMap) as [string, keyof PageInfo][]) {
    const value = pageInfo[pageInfoKey];
    if (value !== undefined && value !== '' && value !== 0) {
      (result as Record<string, unknown>)[filterKey] = value;
    }
  }
  return result;
};

export function EditorSidebar({
  role,
  mediaUid,
  documentData,
  pageInfo,
  open,
  rootRef,
}: EditorSidebarProps): React.ReactElement {
  const [sidebarWidth, setSidebarWidth] =
    React.useState<number>(SIDEBAR_DEFAULT_WIDTH);
  const [sidebarAnimating, setSidebarAnimating] =
    React.useState<boolean>(false);
  const prevOpen = React.useRef<boolean>(open);

  if (prevOpen.current !== open) {
    prevOpen.current = open;
    setSidebarAnimating(true);
  }

  React.useEffect(() => {
    if (!sidebarAnimating) return;
    const timer = window.setTimeout(
      () => setSidebarAnimating(false),
      SIDEBAR_TRANSITION_MS,
    );
    return (): void => {
      window.clearTimeout(timer);
    };
  }, [sidebarAnimating]);

  const handleResizeStart = React.useCallback((): void => {
    setSidebarAnimating(false);
  }, []);

  const handleResize = React.useCallback((clientX: number): void => {
    const root = rootRef.current;
    if (!root) return;
    const rootRect = root.getBoundingClientRect();
    const next = rootRect.right - clientX;
    const clamped = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(SIDEBAR_MAX_WIDTH, next),
    );
    setSidebarWidth(clamped);
  }, [rootRef]);

  const initialArticleFilters = React.useMemo(
    () => buildDefaultFilters(DEFAULT_ARTICLE_FILTERS, pageInfo, {
      pubDate: 'pubDate',
      pageNumber: 'page',
      editionUid: 'editionUid',
      regionUid: 'regionUid',
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const initialImageFilters = React.useMemo(
    () => buildDefaultFilters(DEFAULT_IMAGE_FILTERS, pageInfo, {
      pubDate: 'pubDate',
      pageNumber: 'page',
      editionUid: 'editionUid',
      regionUid: 'regionUid',
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const initialAdFilters = React.useMemo(
    () => buildDefaultFilters(DEFAULT_AD_FILTERS, pageInfo, {
      pubDate: 'pubDate',
      pageNumber: 'page',
      editionUid: 'editionUid',
      adRegionUid: 'adRegionUid',
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const effectiveMediaUid = pageInfo?.mediaUid ?? mediaUid;

  const [articleFilters, setArticleFilters] =
    React.useState<ArticlePaneFilters>(initialArticleFilters);
  const [articleListRatio, setArticleListRatio] =
    React.useState<number>(DEFAULT_LIST_RATIO);
  const [imageFilters, setImageFilters] =
    React.useState<ImagePaneFilters>(initialImageFilters);
  const [imageListRatio, setImageListRatio] =
    React.useState<number>(DEFAULT_LIST_RATIO);
  const [adFilters, setAdFilters] =
    React.useState<AdPaneFilters>(initialAdFilters);
  const [adListRatio, setAdListRatio] =
    React.useState<number>(DEFAULT_LIST_RATIO);

  const isAdOnly = role === 'ad';

  return (
    <>
      <SidebarResizer
        visible={open}
        animating={sidebarAnimating}
        onResizeStart={handleResizeStart}
        onResize={handleResize}
      />
      <div
        style={{
          width: open ? `${sidebarWidth}px` : '0px',
          transition: sidebarAnimating
            ? `width ${SIDEBAR_TRANSITION_MS}ms ease`
            : 'none',
        }}
        className="flex h-full shrink-0 flex-col overflow-hidden bg-background"
      >
        <Tabs defaultValue={isAdOnly ? 'ad' : 'article'} className="flex h-full flex-col gap-0">
          <TabsList className="h-auto w-full rounded-none p-0 justify-start bg-gray-100 border-b border-b-gray-200">
            {isAdOnly ? (
              <TabsTrigger
                value="ad"
                className="flex-1 rounded-none bg-transparent data-active:border-b-2 data-active:border-b-primary data-active:bg-white data-active:shadow-none max-w-20!"
              >
                광고
              </TabsTrigger>
            ) : (
              <>
                <TabsTrigger
                  value="article"
                  className="flex-1 rounded-none bg-transparent data-active:border-b-2 data-active:border-b-primary data-active:bg-white data-active:shadow-none max-w-20!"
                >
                  기사
                </TabsTrigger>
                <TabsTrigger
                  value="image"
                  className="flex-1 rounded-none bg-transparent data-active:border-b-2 data-active:border-b-primary data-active:bg-white data-active:shadow-none max-w-20!"
                >
                  화상
                </TabsTrigger>
                <TabsTrigger
                  value="pattern"
                  className="flex-1 rounded-none bg-transparent data-active:border-b-2 data-active:border-b-primary data-active:bg-white data-active:shadow-none max-w-20!"
                >
                  패턴
                </TabsTrigger>
                <TabsTrigger
                  value="ad"
                  className="flex-1 rounded-none bg-transparent data-active:border-b-2 data-active:border-b-primary data-active:bg-white data-active:shadow-none max-w-20!"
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
                  mediaUid={effectiveMediaUid}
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
                    mediaUid={effectiveMediaUid}
                    filters={articleFilters}
                    onFiltersChange={setArticleFilters}
                    listRatio={articleListRatio}
                    onListRatioChange={setArticleListRatio}
                  />
                </TabsContent>
                <TabsContent value="image" className="m-0 h-full data-active:block">
                  <ImagePane
                    mediaUid={effectiveMediaUid}
                    filters={imageFilters}
                    onFiltersChange={setImageFilters}
                    listRatio={imageListRatio}
                    onListRatioChange={setImageListRatio}
                  />
                </TabsContent>
                <TabsContent value="pattern" className="m-0 h-full data-active:block">
                  <PagePatternPane mediaUid={effectiveMediaUid ?? ''} documentData={documentData} />
                </TabsContent>
                <TabsContent value="ad" className="m-0 h-full data-active:block">
                  <AdPane
                    mediaUid={effectiveMediaUid}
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
    </>
  );
}