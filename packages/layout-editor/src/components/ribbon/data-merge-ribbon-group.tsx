import * as React from 'react';
import { createLogger } from '@publix/core';
import { RibbonGroup, RibbonLargeButton } from '@publix/ui';
import { Database, Settings2, X } from 'lucide-react';
import { useEditorFeatures } from '../features/features-context';
import { useDataMerge } from '../data-merge';
import { parseCsv, type DataMergeSource, type ParseCsvOptions } from '../../lib/data-merge';

const logger = createLogger('DataMergeRibbonGroup');

/** CSV 파일 피커가 받아들이는 확장자·MIME 목록 */
const CSV_FILE_ACCEPT = '.csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values';

export type DataMergeRibbonGroupProps = {
  onSelectDataSource?: () => Promise<DataMergeSource | null | undefined>;
  onOpenPlacementOptions?: () => void;
};

/**
 * 데이터 병합 리본 그룹 — 데이터 소스 선택·제거와 데이터 병합 옵션 진입을 제공한다.
 *
 * 필드 삽입·미리보기·병합 문서 생성은 {@link DataMergePanel}(화면 우하단 floating 패널)로
 * 이동해 리본에는 데이터 소스와 옵션만 남긴다.
 *
 * @param props - 리본 그룹 props
 * @param props.onSelectDataSource - 호스트 데이터 소스 선택 콜백. 미주입 시 로컬 CSV 파일 피커를 사용한다
 * @param props.onOpenPlacementOptions - 데이터 병합 옵션 다이얼로그 열기 콜백
 * @returns 데이터 병합 리본 그룹 엘리먼트
 * @throws `DataMergeProvider`·`FeaturesProvider` 밖에서 렌더하면 컨텍스트 훅이 throw한다
 */
export const DataMergeRibbonGroup: React.FC<DataMergeRibbonGroupProps> = ({
  onSelectDataSource,
  onOpenPlacementOptions,
}) => {
  const features = useEditorFeatures();
  const { source, delimiter, selectSource, clearSource } = useDataMerge();

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  if (!features.dataMerge) return null;

  const handleSelectSourceClick = (): void => {
    if (onSelectDataSource === undefined) {
      fileInputRef.current?.click();
      return;
    }
    void Promise.resolve(onSelectDataSource())
      .then((nextSource) => {
        if (nextSource !== null && nextSource !== undefined) {
          selectSource(nextSource);
        }
      })
      .catch((err: unknown) => {
        logger.error('Failed to select host data source', err);
      });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const csvOptions: ParseCsvOptions = delimiter === 'auto' ? {} : { delimiter };
      selectSource(parseCsv(text, csvOptions));
    } catch (err: unknown) {
      logger.error('Failed to parse CSV data source', err);
    } finally {
      e.target.value = '';
    }
  };

  return (
    <RibbonGroup label="데이터 병합">
      <input
        ref={fileInputRef}
        type="file"
        accept={CSV_FILE_ACCEPT}
        className="hidden"
        onChange={(e): void => {
          void handleFileChange(e);
        }}
      />
      <RibbonLargeButton
        icon={<Database className="size-6" />}
        label="데이터소스"
        onClick={handleSelectSourceClick}
      />
      {source && <RibbonLargeButton icon={<X className="size-6" />} label="제거" onClick={clearSource} />}
      <RibbonLargeButton
        icon={<Settings2 className="size-6" />}
        label="옵션"
        onClick={() => onOpenPlacementOptions?.()}
      />
    </RibbonGroup>
  );
};
