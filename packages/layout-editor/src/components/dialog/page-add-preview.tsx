/**
 * 페이지 추가 다이얼로그의 우측 미리보기 + 요약.
 *
 * 읽기 전용 `LayoutEditor role="viewer"`로 현재 사양을 렌더링하고,
 * 편집 가능 폭·단 수·총 사용 폭·검증 사유를 요약한다.
 */
import * as React from 'react';
import { Label } from '@publix/ui';
import type { DocumentData } from 'layout-element/react';
import { LayoutEditor } from '../layout-editor';

/** {@link PageAddPreview} props. */
export type PageAddPreviewProps = {
  /** 미리보기 문서. 사양이 유효하지 않으면 null. */
  previewPageData: DocumentData | null;
  /** 좌우 여백을 제외한 편집 가능 폭(mm). */
  editableWidth: number;
  /** 활성 단 수. */
  columnCount: number;
  /** 단 너비 + 간격의 총 사용 폭(mm). */
  totalUsedWidth: number;
  /** 확인을 막는 검증 사유. 없으면 null. */
  validationError: string | null;
  /** 제본선·대칭 적용 안내 문구 (선택). */
  helperNote?: string | undefined;
};

/**
 * 페이지 추가 미리보기/요약.
 *
 * @param props - {@link PageAddPreviewProps}
 * @returns 미리보기와 요약 React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export const PageAddPreview = ({
  previewPageData,
  editableWidth,
  columnCount,
  totalUsedWidth,
  validationError,
  helperNote,
}: PageAddPreviewProps): React.ReactElement => {
  return (
    <div className="flex flex-col gap-2">
      <Label className="text-sm font-medium">미리보기</Label>
      {previewPageData ? (
        <LayoutEditor initialPageData={previewPageData} role="viewer" className="w-125 h-130" />
      ) : (
        <div className="rounded border bg-muted/50 p-3 flex items-center justify-center h-130">
          <span className="text-sm text-muted-foreground">규격을 설정하세요</span>
        </div>
      )}
      <div className="text-xs text-muted-foreground">
        <div className="flex justify-between px-6 gap-4">
          <span>편집 가능 <span className="font-mono">{editableWidth.toFixed(1)}</span>mm</span>
          <span>단 <span className="font-mono">{columnCount}</span>개</span>
          <span>총 사용 <span className="font-mono">{totalUsedWidth.toFixed(1)}</span>mm</span>
        </div>
        {helperNote !== undefined && helperNote.length > 0 && (
          <p className="px-6 pt-1 text-muted-foreground">{helperNote}</p>
        )}
        {validationError !== null && (
          <p className="px-6 pt-1 text-destructive">{validationError}</p>
        )}
      </div>
    </div>
  );
};
