import * as React from 'react';
import type { DataMergeOptions } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts/edit-manager-context';
import type { DataMergeSource } from '../../lib/data-merge';

/**
 * 데이터 병합 세션 상태.
 *
 * 데이터 소스(CSV 원문·전체 레코드)는 문서 JSON을 오염시키지 않도록 **비영속(세션)**이며,
 * 필드명만 `dataFieldName` 토큰으로 문서에 이미 영속된다. 미리보기·레코드 내비게이션은
 * `EditManager.setDataRecordContext`를 통해 엔진 라이브 치환을 트리거한다.
 */
export type DataMergeContextValue = {
  /** 현재 선택된 데이터 소스 (미선택 시 null) */
  source: DataMergeSource | null;
  /** 활성 레코드 인덱스 (0-based) */
  activeRecordIndex: number;
  /** 미리보기 ON/OFF */
  previewEnabled: boolean;
  /** 병합 기본 옵션 (배치 옵션 다이얼로그에서 편집) */
  options: DataMergeOptions;
  selectSource: (source: DataMergeSource) => void;
  clearSource: () => void;
  setPreviewEnabled: (enabled: boolean) => void;
  setActiveRecordIndex: (index: number) => void;
  setOptions: (options: DataMergeOptions) => void;
};

const DataMergeContext = React.createContext<DataMergeContextValue | null>(null);

export type DataMergeProviderProps = {
  children: React.ReactNode;
};

/**
 * {@link LayoutEditor}가 데이터 병합 세션 상태를 하부 트리에 공급한다.
 * `EditManagerProvider` 내부에 마운트되어 `useEditManagerContext`로 활성 레코드를 주입한다.
 */
export function DataMergeProvider({ children }: DataMergeProviderProps): React.ReactElement {
  const editManager = useEditManagerContext();
  const [source, setSource] = React.useState<DataMergeSource | null>(null);
  const [activeRecordIndex, setActiveRecordIndexState] = React.useState(0);
  const [previewEnabled, setPreviewEnabledState] = React.useState(false);
  const [options, setOptionsState] = React.useState<DataMergeOptions>({});

  // 라이브 미리보기 — 미리보기 ON + 소스 존재 시 활성 레코드를 엔진에 주입하고,
  // OFF(또는 소스 없음)면 `undefined`를 주입해 자리표시자(`«필드명»`)를 복원한다.
  React.useEffect(() => {
    const record = previewEnabled && source !== null ? source.records[activeRecordIndex] : undefined;
    editManager?.setDataRecordContext(record);
  }, [editManager, previewEnabled, source, activeRecordIndex]);

  const value = React.useMemo<DataMergeContextValue>(() => {
    const recordCount = source?.records.length ?? 0;
    return {
      source,
      activeRecordIndex,
      previewEnabled,
      options,
      selectSource: (next: DataMergeSource): void => {
        setSource(next);
        setActiveRecordIndexState(0);
      },
      clearSource: (): void => {
        setSource(null);
        setActiveRecordIndexState(0);
        setPreviewEnabledState(false);
      },
      setPreviewEnabled: (enabled: boolean): void => setPreviewEnabledState(enabled),
      setActiveRecordIndex: (index: number): void => {
        if (recordCount === 0) {
          setActiveRecordIndexState(0);
          return;
        }
        setActiveRecordIndexState(Math.max(0, Math.min(recordCount - 1, Math.trunc(index))));
      },
      setOptions: (next: DataMergeOptions): void => setOptionsState(next),
    };
  }, [source, activeRecordIndex, previewEnabled, options]);

  return <DataMergeContext.Provider value={value}>{children}</DataMergeContext.Provider>;
}

/**
 * 데이터 병합 세션 상태를 읽는다. Provider 밖에서는 throw한다.
 *
 * @returns 확정된 데이터 병합 세션 상태 + 액션
 * @throws Provider 외부 사용 시
 */
export function useDataMerge(): DataMergeContextValue {
  const ctx = React.useContext(DataMergeContext);
  if (ctx === null) {
    throw new Error('useDataMerge must be used within DataMergeProvider');
  }
  return ctx;
}
