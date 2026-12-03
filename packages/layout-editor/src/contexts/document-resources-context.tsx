import * as React from 'react';
import type { CMYKColorSet, ListDefinition, NamedStyleDefinition } from 'layout-element/react';
import type { ColorOption } from '../components/text-style/text-style';
import { EditorResourceRegistry } from '../lib/editor-resources';

export type DocumentResourcesContextValue = {
  /** LayoutEditor 내부에서 공급 중인지 여부. false면 단독 마운트(테스트 등). */
  hasDocumentContext: boolean;
  /** 현재 문서의 `pageData.colors`에서 파생된 색상 옵션 목록 (단일 소스). */
  colorOptions: ColorOption[];
  /** 현재 문서의 원본 `CMYKColorSet` (`pageData.colors ?? {}`). */
  colors: CMYKColorSet;
  /** 현재 문서의 명명 스타일 배열 (`pageData.styles ?? []`). */
  styles: NamedStyleDefinition[];
  /** 현재 문서의 명명 목록 정의 배열 (`pageData.lists ?? []`). */
  lists: ListDefinition[];
  /** 인앱 명명 스타일 관리 다이얼로그 열기 */
  openNamedStyleDialog?: (initialTab?: 'paragraph' | 'character', initialStyleName?: string) => void;
  /** 인앱 CMYK 색상 스와치 관리 다이얼로그 열기 */
  openCmykSwatchDialog?: () => void;
  /** 인앱 목록 정의 관리 다이얼로그 열기 */
  openDefineListsDialog?: () => void;
};

const DEFAULT_DOCUMENT_RESOURCES_CONTEXT: DocumentResourcesContextValue = {
  hasDocumentContext: false,
  colorOptions: [],
  colors: {},
  styles: [],
  lists: [],
};

const DocumentResourcesContext = React.createContext<DocumentResourcesContextValue>(
  DEFAULT_DOCUMENT_RESOURCES_CONTEXT,
);

/**
 * 현재 문서의 `colors`/`styles` 단일 소스와 인앱 스타일·색상 관리 다이얼로그 진입점을 공급한다.
 */
export const DocumentResourcesProvider = DocumentResourcesContext.Provider;

/**
 * 현재 문서 리소스 컨텍스트를 조회한다.
 */
export const useDocumentResources = (): DocumentResourcesContextValue =>
  React.useContext(DocumentResourcesContext);

/**
 * 문서 리소스 컨텍스트의 색상 목록을 반환한다.
 * 컨텍스트가 공급되지 않은 단독 마운트 환경에서는 `EditorResourceRegistry.loadColors()`로 폴백한다.
 */
export const useResolvedColorOptions = (
  enabled = true,
  resourcesVersion = 0,
): ColorOption[] => {
  const docResources = useDocumentResources();
  const [fallbackColorOptions, setFallbackColorOptions] = React.useState<ColorOption[]>([]);

  React.useEffect(() => {
    if (!enabled || docResources.hasDocumentContext) return;
    let cancelled = false;
    void EditorResourceRegistry.loadColors()
      .then((items) => {
        if (!cancelled) setFallbackColorOptions(items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, resourcesVersion, docResources.hasDocumentContext]);

  return docResources.hasDocumentContext ? docResources.colorOptions : fallbackColorOptions;
};
