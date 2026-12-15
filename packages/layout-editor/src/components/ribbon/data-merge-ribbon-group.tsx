import * as React from 'react';
import { createLogger } from '@publix/core';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  RibbonButton,
  RibbonGroup,
  RibbonLargeButton,
  RibbonRow,
  RibbonSeparator,
  RibbonStack,
  RibbonToggleButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@publix/ui';
import { ChevronLeft, ChevronRight, Database, Eye, FileSpreadsheet, Files, Settings2, X } from 'lucide-react';
import { useEditorFeatures } from '../features/features-context';
import { useDataMerge } from '../data-merge';
import { useEditManagerContext } from '../../contexts/edit-manager-context';
import { parseCsv, type DataMergeSource, type ParseCsvOptions } from '../../lib/data-merge';

const logger = createLogger('DataMergeRibbonGroup');

const FIRST_RECORD_NUMBER = 1;
const EMPTY_RECORD_LABEL = '0';

type DelimiterOption = 'auto' | ',' | '\t' | ';';

const DELIMITER_ITEMS: ReadonlyArray<{ value: DelimiterOption; label: string }> = [
  { value: 'auto', label: '구분자: 자동' },
  { value: ',', label: '구분자: 쉼표 (,)' },
  { value: '\t', label: '구분자: 탭 (Tab)' },
  { value: ';', label: '구분자: 세미콜론 (;)' },
];

/** CSV 파일 피커가 받아들이는 확장자·MIME 목록 */
const CSV_FILE_ACCEPT = '.csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values';

/**
 * 드롭다운·셀렉트 트리거의 마우스 누름이 텍스트 편집 포커스를 뺏지 않게 한다.
 *
 * @param e - 트리거의 마우스 이벤트
 * @returns 없음
 * @throws 없음
 */
const preventFocus = (e: React.MouseEvent): void => {
  e.preventDefault();
  e.stopPropagation();
};

/**
 * 구분자 셀렉트의 선택 값이 유효한 구분자 옵션인지 판정한다.
 *
 * @param value - 셀렉트에서 전달된 선택 값
 * @returns 유효한 구분자 옵션이면 `true`
 * @throws 없음
 */
const isDelimiterOption = (value: string): value is DelimiterOption =>
  DELIMITER_ITEMS.some((item) => item.value === value);

/**
 * 삽입 가능한 텍스트 필드만 남긴다 — `@` 접두 이미지 필드(v1 범위 외)와 이름이 빈 열은 제외한다.
 *
 * @param field - 데이터 소스의 필드명
 * @returns 삽입 목록에 포함할 수 있으면 `true`
 * @throws 없음
 */
const isInsertableTextField = (field: string): boolean => !field.startsWith('@') && field.trim().length > 0;

export type DataMergeRibbonGroupProps = {
  isTextEditing?: boolean;
  noteFocused?: boolean;
  onSelectDataSource?: () => Promise<DataMergeSource | null | undefined>;
  onOpenMergeDialog?: () => void;
  onOpenPlacementOptions?: () => void;
  /** 필드 삽입 드롭다운이 닫힐 때 텍스트 편집 포커스를 복원하는 리본 공용 콜백. */
  onSelectClose?: () => void;
};

/**
 * 데이터 병합 리본 그룹 (InDesign "데이터 병합 패널" 리본 진입 대응).
 *
 * 데이터 소스 선택·제거(구분자 옵션 포함), 텍스트 필드 삽입(`@` 이미지 필드 제외),
 * 미리보기/레코드 내비게이션(번호 직접 입력 포함), 병합 문서 생성·배치 옵션을 제공한다.
 * `features.dataMerge === false`면 렌더하지 않는다.
 *
 * @param props - 리본 그룹 props
 * @param props.isTextEditing - 텍스트 편집 중 여부 (필드 삽입 가능 조건)
 * @param props.noteFocused - 각주 편집 중 여부 (`true`면 필드 삽입 불가)
 * @param props.onSelectDataSource - 호스트 데이터 소스 선택 콜백. 미주입 시 로컬 CSV 파일 피커를 사용한다
 * @param props.onOpenMergeDialog - 병합 다이얼로그 열기 콜백
 * @param props.onOpenPlacementOptions - 배치 옵션 다이얼로그 열기 콜백
 * @param props.onSelectClose - 필드 삽입 드롭다운 닫힘 시 편집 포커스 복원 콜백
 * @returns 데이터 병합 리본 그룹 엘리먼트
 * @throws `DataMergeProvider`·`FeaturesProvider` 밖에서 렌더하면 컨텍스트 훅이 throw한다
 */
export const DataMergeRibbonGroup: React.FC<DataMergeRibbonGroupProps> = ({
  isTextEditing = true,
  noteFocused = false,
  onSelectDataSource,
  onOpenMergeDialog,
  onOpenPlacementOptions,
  onSelectClose,
}) => {
  const features = useEditorFeatures();
  const editManager = useEditManagerContext();
  const { source, activeRecordIndex, previewEnabled, selectSource, clearSource, setPreviewEnabled, setActiveRecordIndex } =
    useDataMerge();

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [delimiter, setDelimiter] = React.useState<DelimiterOption>('auto');
  const [recordInput, setRecordInput] = React.useState<string>(String(FIRST_RECORD_NUMBER));

  const recordCount = source?.records.length ?? 0;

  React.useEffect(() => {
    setRecordInput(recordCount > 0 ? String(activeRecordIndex + FIRST_RECORD_NUMBER) : EMPTY_RECORD_LABEL);
  }, [activeRecordIndex, recordCount]);

  if (!features.dataMerge) return null;

  const textFields = (source?.fields ?? []).filter(isInsertableTextField);

  /**
   * 데이터 소스 선택 버튼 — 호스트 콜백이 있으면 호출하고, 없으면 로컬 파일 피커를 연다.
   *
   * @returns 없음
   * @throws 없음 (호스트 콜백의 거부는 로그로 기록한다)
   */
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

  /**
   * 선택된 로컬 파일을 읽어 CSV로 파싱해 데이터 소스로 설정한다.
   *
   * @param e - 파일 입력의 change 이벤트
   * @returns 읽기·파싱이 끝나면 resolve (같은 파일을 다시 선택할 수 있도록 입력값을 초기화한다)
   * @throws 없음 (읽기·파싱 실패는 로그로 기록한다)
   */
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

  /**
   * 레코드 번호 입력을 확정한다 — 레코드 범위로 잘라 적용하고 입력란에 확정값을 다시 표시한다.
   *
   * @returns 없음
   * @throws 없음
   */
  const commitRecordInput = (): void => {
    if (recordCount === 0) {
      setRecordInput(EMPTY_RECORD_LABEL);
      return;
    }
    const parsed = Number.parseInt(recordInput.trim(), 10);
    const clampedIndex = Number.isFinite(parsed)
      ? Math.max(0, Math.min(recordCount - 1, parsed - FIRST_RECORD_NUMBER))
      : activeRecordIndex;
    setActiveRecordIndex(clampedIndex);
    setRecordInput(String(clampedIndex + FIRST_RECORD_NUMBER));
  };

  const canInsertField = textFields.length > 0 && isTextEditing && !noteFocused;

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
        label={source ? '데이터 소스 변경' : '데이터 소스 선택'}
        onClick={handleSelectSourceClick}
      />
      {source && <RibbonLargeButton icon={<X className="size-6" />} label="제거" onClick={clearSource} />}

      {onSelectDataSource === undefined && (
        <RibbonStack>
          <Select
            value={delimiter}
            onValueChange={(value): void => {
              if (value !== null && isDelimiterOption(value)) setDelimiter(value);
            }}
            items={DELIMITER_ITEMS}
          >
            <SelectTrigger className="h-6 w-28 text-xs" aria-label="CSV 구분자">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DELIMITER_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </RibbonStack>
      )}

      <DropdownMenu
        onOpenChange={(open: boolean): void => {
          if (!open) onSelectClose?.();
        }}
      >
        <DropdownMenuTrigger
          render={
            <RibbonLargeButton
              icon={<FileSpreadsheet className="size-6" />}
              label="필드 삽입"
              disabled={!canInsertField}
              chevron
              onMouseDown={preventFocus}
            />
          }
        />
        <DropdownMenuContent align="start">
          {textFields.length === 0 ? (
            <DropdownMenuItem disabled>삽입 가능한 텍스트 필드가 없습니다</DropdownMenuItem>
          ) : (
            textFields.map((field, index) => (
              <DropdownMenuItem key={`${field}-${index}`} onClick={() => editManager?.insertDataField(field)}>
                {field}
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <RibbonSeparator />

      <RibbonStack>
        <RibbonRow>
          <Tooltip>
            <TooltipTrigger
              render={
                <RibbonToggleButton
                  active={previewEnabled}
                  onClick={() => setPreviewEnabled(!previewEnabled)}
                  disabled={recordCount === 0}
                  aria-label="미리보기"
                >
                  <Eye className="size-4" />
                </RibbonToggleButton>
              }
            />
            <TooltipContent side="bottom">데이터 병합 미리보기</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <RibbonButton
                  aria-label="이전 레코드"
                  disabled={recordCount === 0 || activeRecordIndex === 0}
                  onClick={() => setActiveRecordIndex(activeRecordIndex - 1)}
                >
                  <ChevronLeft className="size-4" />
                </RibbonButton>
              }
            />
            <TooltipContent side="bottom">이전 레코드</TooltipContent>
          </Tooltip>
          <Input
            type="number"
            min={recordCount > 0 ? FIRST_RECORD_NUMBER : 0}
            max={recordCount}
            step={1}
            disabled={recordCount === 0}
            aria-label="레코드 번호"
            className="h-6 w-12 px-1 text-center text-xs"
            value={recordInput}
            onChange={(e): void => setRecordInput(e.target.value)}
            onBlur={commitRecordInput}
            onKeyDown={(e): void => {
              if (e.key === 'Enter') {
                commitRecordInput();
                e.currentTarget.blur();
              }
            }}
          />
          <span className="px-0.5 text-xs text-muted-foreground">/ {recordCount}</span>
          <Tooltip>
            <TooltipTrigger
              render={
                <RibbonButton
                  aria-label="다음 레코드"
                  disabled={recordCount === 0 || activeRecordIndex >= recordCount - 1}
                  onClick={() => setActiveRecordIndex(activeRecordIndex + 1)}
                >
                  <ChevronRight className="size-4" />
                </RibbonButton>
              }
            />
            <TooltipContent side="bottom">다음 레코드</TooltipContent>
          </Tooltip>
        </RibbonRow>
      </RibbonStack>

      <RibbonSeparator />

      <RibbonLargeButton
        icon={<Files className="size-6" />}
        label="병합 문서 생성"
        disabled={recordCount === 0}
        onClick={() => onOpenMergeDialog?.()}
      />
      <RibbonLargeButton
        icon={<Settings2 className="size-6" />}
        label="배치 옵션"
        onClick={() => onOpenPlacementOptions?.()}
      />
    </RibbonGroup>
  );
};
