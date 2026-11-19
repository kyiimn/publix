import * as React from 'react';
import { resolveFeatures, type LayoutEditorFeatures } from '../features/features';

const FeaturesContext = React.createContext<Required<LayoutEditorFeatures>>(resolveFeatures());

/** {@link LayoutEditor}가 resolveFeatures로 병합한 결과를 하부 트리에 공급한다. */
export function FeaturesProvider({ features, children }: {
  features: Required<LayoutEditorFeatures>;
  children: React.ReactNode;
}): React.ReactElement {
  return <FeaturesContext.Provider value={features}>{children}</FeaturesContext.Provider>;
}

/**
 * 확정된 편집기 피처 집합을 읽는다. Provider 밖에서는 기본값(전부 ON)을 반환한다.
 *
 * @returns 모든 피처가 확정된 값
 */
export function useEditorFeatures(): Required<LayoutEditorFeatures> {
  return React.useContext(FeaturesContext);
}
