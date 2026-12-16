import * as React from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
} from '@publix/ui';
import { ChevronLeft, ChevronRight, Eye, FileSpreadsheet, Files } from 'lucide-react';
import { useDataMerge } from '../data-merge';
import { useEditManagerContext } from '../../contexts/edit-manager-context';

const FIRST_RECORD_NUMBER = 1;
const EMPTY_RECORD_LABEL = '0';
const PANEL_TITLE = '데이터 병합';

/** 삽입 가능한 텍스트 필드만 남긴다 — `@` 접두 이미지 필드와 빈 이름 열은 제외한다. */
const isInsertableTextField = (field: string): boolean => !field.startsWith('@') && field.trim().length > 0;

type DataMergePanelProps = {
  /** 텍스트 편집 중 여부 (필드 삽입 가능 조건). */
  isTextEditing: boolean;
  /** 각주 편집 중 여부 (`true`면 필드 삽입 불가). */
  noteFocused: boolean;
  /** 병합 다이얼로그 열기 콜백. */
  onOpenMergeDialog: () => void;
  /** 필드 삽입 드롭다운이 닫힐 때 텍스트 편집 포커스를 복원하는 콜백. */
  onSelectClose?: () => void;
};

/**
 * 데이터 병합 작업 패널 — 필드 삽입·미리보기/레코드 내비게이션·병합 문서 생성을
 * 화면 우하단에 떠 있는 카드로 제공한다 (Place Gun 패널과 같은 위치).
 *
 * 데이터 소스가 로드되면 나타나며, 리본에는 데이터 소스 선택·제거·옵션만 남긴다.
 *
 * @param props - {@link DataMergePanelProps}
 * @returns 데이터 병합 패널 JSX. 소스가 없으면 `null`.
 *
 * @example
 * ```tsx
 * <DataMergePanel
 *   isTextEditing={toolbarMode === 'text-edit'}
 *   noteFocused={noteFocused}
 *   onOpenMergeDialog={() => setMergeDialogOpen(true)}
 *   onSelectClose={handleSelectCloseRestoreFocus}
 * />
 * ```
 */
export function DataMergePanel({
  isTextEditing,
  noteFocused,
  onOpenMergeDialog,
  onSelectClose,
}: DataMergePanelProps): React.ReactElement | null {
  const { source, activeRecordIndex, previewEnabled, setPreviewEnabled, setActiveRecordIndex } = useDataMerge();
  const editManager = useEditManagerContext();
  const [recordInput, setRecordInput] = React.useState<string>(String(FIRST_RECORD_NUMBER));

  const recordCount = source?.records.length ?? 0;
  const textFields = (source?.fields ?? []).filter(isInsertableTextField);

  React.useEffect(() => {
    setRecordInput(recordCount > 0 ? String(activeRecordIndex + FIRST_RECORD_NUMBER) : EMPTY_RECORD_LABEL);
  }, [activeRecordIndex, recordCount]);

  if (source === null) return null;

  const canInsertField = textFields.length > 0 && isTextEditing && !noteFocused;

  /** 레코드 번호 입력을 확정한다 — 범위로 잘라 적용하고 확정값을 다시 표시한다. */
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

  return (
    <div className="absolute right-6 bottom-20 z-100000 w-64 border bg-card shadow-lg">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <span className="text-xs font-semibold text-foreground">{PANEL_TITLE}</span>
        <span className="text-[10px] font-medium text-muted-foreground tabular-nums">/ {recordCount}</span>
      </div>

      <div className="space-y-3 p-3">
        <DropdownMenu
          onOpenChange={(open: boolean): void => {
            if (!open) onSelectClose?.();
          }}
        >
          <DropdownMenuTrigger
            disabled={!canInsertField}
            render={(props) => (
              <Button
                {...props}
                disabled={!canInsertField}
                variant="outline"
                size="sm"
                className="w-full justify-start gap-1.5"
              >
                <FileSpreadsheet className="size-3.5" />
                <span>필드 삽입</span>
              </Button>
            )}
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

        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant={previewEnabled ? 'secondary' : 'ghost'}
            size="icon"
            className="size-6"
            aria-label="미리보기"
            aria-pressed={previewEnabled}
            disabled={recordCount === 0}
            onClick={() => setPreviewEnabled(!previewEnabled)}
          >
            <Eye className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label="이전 레코드"
            disabled={recordCount === 0 || activeRecordIndex === 0}
            onClick={() => setActiveRecordIndex(activeRecordIndex - 1)}
          >
            <ChevronLeft className="size-3.5" />
          </Button>
          <Input
            type="number"
            min={recordCount > 0 ? FIRST_RECORD_NUMBER : 0}
            max={recordCount}
            step={1}
            disabled={recordCount === 0}
            aria-label="레코드 번호"
            className="h-6 flex-1 px-1 text-center text-xs"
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
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label="다음 레코드"
            disabled={recordCount === 0 || activeRecordIndex >= recordCount - 1}
            onClick={() => setActiveRecordIndex(activeRecordIndex + 1)}
          >
            <ChevronRight className="size-3.5" />
          </Button>
        </div>

        <Button
          type="button"
          variant="default"
          size="sm"
          className="w-full gap-1.5"
          disabled={recordCount === 0}
          onClick={onOpenMergeDialog}
        >
          <Files className="size-3.5" />
          <span>병합 문서 생성</span>
        </Button>
      </div>
    </div>
  );
}
