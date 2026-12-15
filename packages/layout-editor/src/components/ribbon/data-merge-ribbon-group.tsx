import * as React from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  RibbonButton,
  RibbonGroup,
  RibbonLargeButton,
  RibbonToggleButton,
} from '@publix/ui';
import { ChevronLeft, ChevronRight, Database, Eye, FileSpreadsheet, Files, Settings2, X } from 'lucide-react';
import { useEditorFeatures } from '../features/features-context';
import { useDataMerge } from '../data-merge/data-merge-context';
import { useEditManagerContext } from '../../contexts/edit-manager-context';
import { parseCsv } from '../../lib/data-merge';

export type DataMergeRibbonGroupProps = {
  onOpenMergeDialog?: () => void;
  onOpenPlacementOptions?: () => void;
};

/**
 * 데이터 병합 리본 그룹 (InDesign "데이터 병합 패널" 리본 진입 대응).
 *
 * 데이터 소스 선택·제거, 필드 삽입, 미리보기/레코드 내비게이션, 병합 문서 생성·배치 옵션을
 * 제공한다. `features.dataMerge === false`면 렌더하지 않는다.
 */
export const DataMergeRibbonGroup: React.FC<DataMergeRibbonGroupProps> = ({ onOpenMergeDialog, onOpenPlacementOptions }) => {
  const features = useEditorFeatures();
  const editManager = useEditManagerContext();
  const { source, activeRecordIndex, previewEnabled, selectSource, clearSource, setPreviewEnabled, setActiveRecordIndex } =
    useDataMerge();

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  if (!features.dataMerge) return null;

  const recordCount = source?.records.length ?? 0;
  const fields = source?.fields ?? [];

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      selectSource(parseCsv(text));
    } finally {
      e.target.value = '';
    }
  };

  const preventFocus = (e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <RibbonGroup label="데이터 병합">
      <div className="flex items-center gap-0.5">
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values"
          className="hidden"
          onChange={handleFileChange}
        />
        <RibbonLargeButton
          icon={<Database className="size-4" />}
          label={source ? '데이터 소스 변경' : '데이터 소스 선택'}
          onClick={() => fileInputRef.current?.click()}
        />
        {source && <RibbonLargeButton icon={<X className="size-4" />} label="제거" onClick={clearSource} />}

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <RibbonLargeButton
                icon={<FileSpreadsheet className="size-4" />}
                label="필드 삽입"
                disabled={fields.length === 0}
                chevron
                onMouseDown={preventFocus}
              />
            }
          />
          <DropdownMenuContent align="start">
            {fields.length === 0 ? (
              <DropdownMenuItem disabled>데이터 소스를 먼저 선택하세요</DropdownMenuItem>
            ) : (
              fields.map((field) => (
                <DropdownMenuItem key={field} onClick={() => editManager?.insertDataField(field)}>
                  {field}
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="mx-1 h-8 w-px bg-border" />

        <RibbonToggleButton
          active={previewEnabled}
          onClick={() => setPreviewEnabled(!previewEnabled)}
          disabled={recordCount === 0}
          aria-label="미리보기"
        >
          <Eye className="size-4" />
        </RibbonToggleButton>
        <RibbonButton
          aria-label="이전 레코드"
          disabled={recordCount === 0 || activeRecordIndex === 0}
          onClick={() => setActiveRecordIndex(activeRecordIndex - 1)}
        >
          <ChevronLeft className="size-4" />
        </RibbonButton>
        <span className="min-w-12 px-1 text-center text-xs text-muted-foreground">
          {recordCount > 0 ? `${activeRecordIndex + 1}/${recordCount}` : '0/0'}
        </span>
        <RibbonButton
          aria-label="다음 레코드"
          disabled={recordCount === 0 || activeRecordIndex >= recordCount - 1}
          onClick={() => setActiveRecordIndex(activeRecordIndex + 1)}
        >
          <ChevronRight className="size-4" />
        </RibbonButton>

        <div className="mx-1 h-8 w-px bg-border" />

        <RibbonLargeButton
          icon={<Files className="size-4" />}
          label="병합 문서 생성"
          disabled={recordCount === 0}
          onClick={() => onOpenMergeDialog?.()}
        />
        <RibbonLargeButton icon={<Settings2 className="size-4" />} label="배치 옵션" onClick={() => onOpenPlacementOptions?.()} />
      </div>
    </RibbonGroup>
  );
};
