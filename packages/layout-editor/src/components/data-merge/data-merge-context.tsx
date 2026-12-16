import * as React from 'react';
import type { DataMergeOptions, DataRecord, EditManager } from 'layout-element/react';
import { useEditManagerContext } from '../../contexts/edit-manager-context';
import type { DataMergeSource } from '../../lib/data-merge';

/**
 * 데이터 병합 세션 상태.
 *
 * 데이터 소스(CSV 원문·전체 레코드)는 문서 JSON을 오염시키지 않도록 **비영속(세션)**이며,
 * 필드명만 `dataFieldName` 토큰으로 문서에 이미 영속된다. 미리보기·레코드 내비게이션은
 * `EditManager.setDataRecordContext`를 통해 엔진 라이브 치환을 트리거한다.
 */
/** 로컬 CSV 파싱 구분자 (`auto` = 자동 감지). */
export type DelimiterOption = 'auto' | ',' | '\t' | ';';

export type DataMergeContextValue = {
  /** 현재 선택된 데이터 소스 (미선택 시 null) */
  source: DataMergeSource | null;
  /** 활성 레코드 인덱스 (0-based) */
  activeRecordIndex: number;
  /** 미리보기 ON/OFF */
  previewEnabled: boolean;
  /** 병합 기본 옵션 (배치 옵션 다이얼로그에서 편집) */
  options: DataMergeOptions;
  /** 로컬 CSV 파싱 구분자 (데이터 병합 옵션 다이얼로그에서 편집) */
  delimiter: DelimiterOption;
  /** 데이터 소스를 교체하고 활성 레코드를 첫 레코드로 초기화한다. */
  selectSource: (source: DataMergeSource) => void;
  /** 데이터 소스와 미리보기를 해제한다. */
  clearSource: () => void;
  /** 미리보기 ON/OFF를 설정한다. */
  setPreviewEnabled: (enabled: boolean) => void;
  /** 활성 레코드를 설정한다. 레코드 수 범위로 잘라 적용한다. */
  setActiveRecordIndex: (index: number) => void;
  /** 병합 기본 옵션을 교체한다. */
  setOptions: (options: DataMergeOptions) => void;
  /** 로컬 CSV 파싱 구분자를 교체한다. */
  setDelimiter: (delimiter: DelimiterOption) => void;
};

const DataMergeContext = React.createContext<DataMergeContextValue | null>(null);

export type DataMergeProviderProps = {
  children: React.ReactNode;
};

/**
 * {@link LayoutEditor}가 데이터 병합 세션 상태를 하부 트리에 공급한다.
 * `EditManagerProvider` 내부에 마운트되어 `useEditManagerContext`로 활성 레코드를 주입한다.
 *
 * @param props - Provider 자식
 * @param props.children - 데이터 병합 컨텍스트를 소비하는 하부 트리
 * @returns 데이터 병합 Provider
 * @throws 없음
 */
export const DataMergeProvider: React.FC<DataMergeProviderProps> = ({ children }) => {
  const editManager = useEditManagerContext();
  const [source, setSource] = React.useState<DataMergeSource | null>(null);
  const [activeRecordIndex, setActiveRecordIndexState] = React.useState(0);
  const [previewEnabled, setPreviewEnabledState] = React.useState(false);
  const [options, setOptionsState] = React.useState<DataMergeOptions>({});
  const [delimiter, setDelimiterState] = React.useState<DelimiterOption>('auto');
  const lastInjectedRecordRef = React.useRef<DataRecord | undefined>(undefined);
  const lastInjectedEditManagerRef = React.useRef<EditManager | null | undefined>(undefined);

  // 라이브 미리보기 — 미리보기 ON + 소스 존재 시 활성 레코드를 엔진에 주입하고,
  // OFF(또는 소스 없음)면 `undefined`를 주입해 자리표시자(`«필드명»`)를 복원한다.
  // 초기 마운트(undefined -> undefined) 시에는 불필요한 layout/render를 유발하지 않는다.
  React.useEffect(() => {
    const record = previewEnabled && source !== null ? source.records[activeRecordIndex] : undefined;
    if (lastInjectedEditManagerRef.current !== editManager) {
      lastInjectedEditManagerRef.current = editManager;
      lastInjectedRecordRef.current = undefined;
    }
    if (record === lastInjectedRecordRef.current) return;
    lastInjectedRecordRef.current = record;
    editManager?.setDataRecordContext(record);
  }, [editManager, previewEnabled, source, activeRecordIndex]);

  const recordCount = source?.records.length ?? 0;

  const selectSource = React.useCallback((next: DataMergeSource): void => {
    setSource(next);
    setActiveRecordIndexState(0);
  }, []);

  const clearSource = React.useCallback((): void => {
    setSource(null);
    setActiveRecordIndexState(0);
    setPreviewEnabledState(false);
  }, []);

  const setPreviewEnabled = React.useCallback((enabled: boolean): void => {
    setPreviewEnabledState(enabled);
  }, []);

  const setActiveRecordIndex = React.useCallback(
    (index: number): void => {
      if (recordCount === 0 || !Number.isFinite(index)) {
        setActiveRecordIndexState(0);
        return;
      }
      setActiveRecordIndexState(Math.max(0, Math.min(recordCount - 1, Math.trunc(index))));
    },
    [recordCount],
  );

  const setOptions = React.useCallback((next: DataMergeOptions): void => {
    setOptionsState(next);
  }, []);

  const setDelimiter = React.useCallback((next: DelimiterOption): void => {
    setDelimiterState(next);
  }, []);

  const value = React.useMemo<DataMergeContextValue>(
    () => ({
      source,
      activeRecordIndex,
      previewEnabled,
      options,
      delimiter,
      selectSource,
      clearSource,
      setPreviewEnabled,
      setActiveRecordIndex,
      setOptions,
      setDelimiter,
    }),
    [source, activeRecordIndex, previewEnabled, options, delimiter, selectSource, clearSource, setPreviewEnabled, setActiveRecordIndex, setOptions, setDelimiter],
  );

  return <DataMergeContext.Provider value={value}>{children}</DataMergeContext.Provider>;
};

/**
 * 데이터 병합 세션 상태를 읽는다. Provider 밖에서는 throw한다.
 *
 * @returns 확정된 데이터 병합 세션 상태 + 액션
 * @throws Provider 외부 사용 시
 */
export const useDataMerge = (): DataMergeContextValue => {
  const ctx = React.useContext(DataMergeContext);
  if (ctx === null) {
    throw new Error('useDataMerge must be used within DataMergeProvider');
  }
  return ctx;
};
