import * as React from 'react';

/**
 * 호스트(신문 desk 도메인) 사이드바 패널이 검색조건 기본값을 파생하기 위해
 * 라우트로부터 공급받는 지면 정보.
 *
 * `@publix/layout-editor`는 이 구조체나 컨텍스트를 알지 못하며,
 * 오직 `apps/cts/layout` 내부 라우트(Provider)와 desk 패널(Consumer) 사이에서만 사용한다.
 */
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

const PageInfoContext = React.createContext<PageInfo | undefined>(undefined);

/**
 * 호스트 라우트가 현재 편집 중인 신문 지면 정보를 하위 desk 패널에 공급한다.
 *
 * @param props.value - 현재 지면 정보 (`undefined`면 미제공)
 * @param props.children - 하위 트리 (`LayoutEditor` 포함)
 * @returns Context Provider 엘리먼트
 * @throws 없음
 */
export function PageInfoProvider({
  value,
  children,
}: {
  value: PageInfo | undefined;
  children: React.ReactNode;
}): React.ReactElement {
  return <PageInfoContext.Provider value={value}>{children}</PageInfoContext.Provider>;
}

/**
 * 호스트 desk 패널(`ArticlePane`, `ImagePane`, `AdPane`, `PagePatternPane`)에서
 * 현재 지면 정보를 읽는다. Provider 밖에서는 `undefined`를 반환한다.
 *
 * @returns 현재 지면 정보 또는 `undefined`
 * @throws 없음
 */
export function usePageInfo(): PageInfo | undefined {
  return React.useContext(PageInfoContext);
}

