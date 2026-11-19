import * as React from 'react';

/** 패널 상태 bag — LayoutEditor가 소유하고 EditorMetadata.panelStates로 지속화한다. */
const PanelsStateContext = React.createContext<{
  getPanelState: (key: string) => unknown;
  setPanelState: (key: string, value: unknown) => void;
}>({ getPanelState: () => undefined, setPanelState: () => {} });

/** {@link LayoutEditor}가 panelStates 상태와 함께 마운트한다. */
export function PanelsStateProvider({ panelStates, onPanelStateChange, children }: {
  panelStates: Record<string, unknown>;
  onPanelStateChange: (key: string, value: unknown) => void;
  children: React.ReactNode;
}): React.ReactElement {
  const value = React.useMemo(() => ({
    getPanelState: (key: string): unknown => panelStates[key],
    setPanelState: onPanelStateChange,
  }), [panelStates, onPanelStateChange]);
  return <PanelsStateContext.Provider value={value}>{children}</PanelsStateContext.Provider>;
}

/**
 * 패널 UI 상태(예: 검색 필터)를 키 단위로 읽고 쓴다. 상태 형태는 패널(호스트) 소유다.
 * @returns state는 미저장 시 undefined
 */
export function useEditorPanelState<T>(key: string): { state: T | undefined; setState: (value: T) => void } {
  const ctx = React.useContext(PanelsStateContext);
  return {
    state: ctx.getPanelState(key) as T | undefined,
    setState: (value: T): void => { ctx.setPanelState(key, value); },
  };
}
