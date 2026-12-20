import * as React from 'react';

/**
 * DTP 편집 호스트가 사이드바 패널에 공급하는 제목(title) 스코프 정보.
 *
 * 신문(CTS)의 `PageInfo`(매체·게재일·면·판)와 달리 DTP는 지면/발행 조건이 없고
 * 제목 → 에디션 → 문서 3계층만 식별한다.
 *
 * `@publix/layout-editor`는 이 구조체나 컨텍스트를 알지 못하며,
 * 오직 `apps/dtp/layout` 내부 라우트(Provider)와 desk 패널(Consumer) 사이에서만 사용한다.
 */
export type EditorContextValue = {
  /** 제목 UID */
  titleUid: string;
  /** 에디션 UID */
  editionUid: string;
  /** 문서 UID */
  documentUid: string;
};

const EditorContext = React.createContext<EditorContextValue | undefined>(undefined);

/**
 * 호스트 라우트가 현재 편집 중인 DTP 문서의 제목 스코프 정보를 하위 패널에 공급한다.
 *
 * @param props.value - 현재 문서 스코프 정보 (`undefined`면 미제공)
 * @param props.children - 하위 트리 (`LayoutEditor` 포함)
 * @returns Context Provider 엘리먼트
 * @throws 없음
 */
export function EditorContextProvider({
  value,
  children,
}: {
  value: EditorContextValue | undefined;
  children: React.ReactNode;
}): React.ReactElement {
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

/**
 * 호스트 사이드바 패널에서 현재 문서 스코프 정보를 읽는다.
 * Provider 밖에서는 `undefined`를 반환한다.
 *
 * @returns 현재 문서 스코프 정보 또는 `undefined`
 * @throws 없음
 */
export function useEditorContext(): EditorContextValue | undefined {
  return React.useContext(EditorContext);
}
