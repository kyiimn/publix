import * as React from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@publix/ui';
import { ArticlePane, type ArticlePaneFilters } from '@/components/editor/pane/article-pane';
import { ImagePane, type ImagePaneFilters } from '@/components/editor/pane/image-pane';
import { AdPane, type AdPaneFilters } from '@/components/editor/pane/ad-pane';
import { PagePatternPane } from '@/components/editor/pane/page-pattern-pane';
import { PagePane, type PagePaneProps } from '@/components/editor/pane/page-pane';
import { FrameTreePane, type FrameTreeHostProps } from './frame-tree-pane';
import { type LayoutEditorRole } from '@/components/editor/frame-role';
import type { DocumentData } from 'layout-element/react';
import {
  SidebarResizer,
  SIDEBAR_TRANSITION_MS,
} from '@/components/editor/pane/sidebar-resizer';
import { type PageInfo } from '@/components/editor/layout-editor';
import type { SidebarTab } from '@/lib/editor-metadata';

/**
 * {@link EditorSidebar}의 ref를 통해 외부에서 읽을 수 있는 메서드.
 * 사이드바의 현재 필터 상태를 수집하는 데 사용한다.
 */
export type EditorSidebarHandle = {
  /**
   * 현재 사이드바의 활성 탭과 각 패널의 필터 상태를 반환한다.
   * EditorMetadata 저장 시 호출하여 사이드바 상태를 수집한다.
   *
   * @returns 현재 사이드바 탭과 필터 상태
   *
   * @example
   * ```ts
   * const sidebarState = sidebarRef.current?.getFilters();
   * // sidebarState = { activeTab: 'article', articleFilters: {...}, ... }
   * ```
   */
  getFilters: () => {
    activeTab: SidebarTab;
    articleFilters: ArticlePaneFilters;
    imageFilters: ImagePaneFilters;
    adFilters: AdPaneFilters;
  };
  /**
   * 사이드바의 활성 탭을 외부에서 전환한다.
   *
   * @param tab - 전환할 탭
   * @returns void
   */
  switchTab: (tab: SidebarTab) => void;
};

type EditorSidebarProps = {
  className?: string;
  /** LayoutEditor 역할. 'ad'면 광고 탭만 표시한다. */
  role?: LayoutEditorRole;
  /** 현재 지면 데이터. 패턴 탭의 ELEMENT 미리보기에 사용된다. */
  pageData?: DocumentData;
  /** 현재 지면 정보. 각 패널의 검색조건 기본값으로 사용. */
  pageInfo?: PageInfo;
  /** Whether the sidebar is currently open. Controlled by the parent. */
  open: boolean;
  /** Called when the user requests to toggle the sidebar open/close state. */
  onToggle: () => void;
  /**
   * Ref to the layout-editor root element. Used to compute the available width
   * during a resize drag (`rootRect.right - clientX`).
   */
  rootRef: React.RefObject<HTMLElement | null>;
  /** 페이지 패널에 전달할 포커스 상태와 핸들러. */
  pagePane?: PagePaneProps;
  /** 프레임 패널에 전달할 포커스 상태·편집 모드·삭제 핸들러. */
  frameTreePane?: FrameTreeHostProps;
  /** 이전 편집 세션에서 복원할 사이드바 초기 상태. 마운트 시점에만 참조한다. */
  initialSidebarState?: {
    activeTab?: SidebarTab;
    articleFilters?: Partial<ArticlePaneFilters>;
    imageFilters?: Partial<ImagePaneFilters>;
    adFilters?: Partial<AdPaneFilters>;
  };
};

const SIDEBAR_DEFAULT_WIDTH = 400;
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

const EditorSidebar = React.forwardRef<EditorSidebarHandle, EditorSidebarProps>(function EditorSidebar({
  role,
  pageData,
  pageInfo,
  open,
  onToggle,
  rootRef,
  pagePane,
  frameTreePane,
  initialSidebarState,
}, sidebarRef): React.ReactElement {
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
    () => ({
      ...buildDefaultFilters(DEFAULT_ARTICLE_FILTERS, pageInfo, {
        pubDate: 'pubDate',
        pageNumber: 'page',
        editionUid: 'editionUid',
      }), ...initialSidebarState?.articleFilters
    }),
    [pageInfo, initialSidebarState?.articleFilters],
  );
  const initialImageFilters = React.useMemo(
    () => ({
      ...buildDefaultFilters(DEFAULT_IMAGE_FILTERS, pageInfo, {
        pubDate: 'pubDate',
        pageNumber: 'page',
        editionUid: 'editionUid',
      }), ...initialSidebarState?.imageFilters
    }),
    [pageInfo, initialSidebarState?.imageFilters],
  );
  const initialAdFilters = React.useMemo(
    () => ({
      ...buildDefaultFilters(DEFAULT_AD_FILTERS, pageInfo, {
        pubDate: 'pubDate',
        pageNumber: 'page',
        editionUid: 'editionUid',
        adRegionUid: 'adRegionUid',
      }), ...initialSidebarState?.adFilters
    }),
    [pageInfo, initialSidebarState?.adFilters],
  );
  const effectiveMediaUid = pageInfo?.mediaUid;

  const defaultTab: SidebarTab = role === 'ad' ? 'ad' : (initialSidebarState?.activeTab ?? 'article');
  const [activeTab, setActiveTab] = React.useState<SidebarTab>(defaultTab);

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

  React.useEffect(() => {
    setArticleFilters(initialArticleFilters);
  }, [initialArticleFilters]);
  React.useEffect(() => {
    setImageFilters(initialImageFilters);
  }, [initialImageFilters]);
  React.useEffect(() => {
    setAdFilters(initialAdFilters);
  }, [initialAdFilters]);

  React.useImperativeHandle(sidebarRef, (): EditorSidebarHandle => ({
    getFilters: () => ({
      activeTab,
      articleFilters,
      imageFilters,
      adFilters,
    }),
    switchTab: (tab: SidebarTab): void => setActiveTab(tab),
  }), [activeTab, articleFilters, imageFilters, adFilters]);

  const isAdOnly = role === 'ad';
  const showFrameTab = role === 'layout' || role === 'template' || role === 'header';

  React.useEffect(() => {
    if (activeTab === 'frame' && !showFrameTab) setActiveTab(role === 'ad' ? 'ad' : 'article');
  }, [activeTab, showFrameTab, role]);

  return (
    <>
      <SidebarResizer
        open={open}
        onResizeStart={handleResizeStart}
        onResize={handleResize}
        onToggle={onToggle}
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
        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex h-full flex-col gap-0 bg-muted/60">
          <TabsList variant="line" className="h-auto w-full justify-start rounded-none border-b border-b-border p-0">
            {isAdOnly ? (
              <>
                <TabsTrigger
                  value="page"
                  className="max-w-20"
                >
                  페이지
                </TabsTrigger>
                <TabsTrigger
                  value="ad"
                  className="max-w-20"
                >
                  광고
                </TabsTrigger>
              </>
            ) : (
              <>
                <TabsTrigger
                  value="page"
                  className="max-w-20"
                >
                  페이지
                </TabsTrigger>
                {showFrameTab && (
                  <TabsTrigger
                    value="frame"
                    className="max-w-20"
                  >
                    프레임
                  </TabsTrigger>
                )}
                <TabsTrigger
                  value="article"
                  className="max-w-20"
                >
                  기사
                </TabsTrigger>
                <TabsTrigger
                  value="image"
                  className="max-w-20"
                >
                  화상
                </TabsTrigger>
                <TabsTrigger
                  value="pattern"
                  className="max-w-20"
                >
                  패턴
                </TabsTrigger>
                <TabsTrigger
                  value="ad"
                  className="max-w-20"
                >
                  광고
                </TabsTrigger>
              </>
            )}
          </TabsList>
          <div className="flex-1 min-h-0 overflow-hidden border-l">
            {isAdOnly ? (
              <>
                <TabsContent value="page" className="m-0 h-full data-active:block">
                  {pagePane ? <PagePane {...pagePane} /> : null}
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
            ) : (
              <>
                <TabsContent value="page" className="m-0 h-full data-active:block">
                  {pagePane ? <PagePane {...pagePane} /> : null}
                </TabsContent>
                {showFrameTab && (
                  <TabsContent value="frame" className="m-0 h-full data-active:block">
                    {frameTreePane ? <FrameTreePane pageData={pageData} {...frameTreePane} /> : null}
                  </TabsContent>
                )}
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
                  <PagePatternPane mediaUid={effectiveMediaUid ?? ''} pageData={pageData} />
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
});

export { EditorSidebar };