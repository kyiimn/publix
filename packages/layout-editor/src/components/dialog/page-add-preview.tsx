/**
 * 페이지 추가 다이얼로그의 우측 미리보기 + 요약.
 *
 * `LayoutProvider` + `LayoutDocument`로 현재 사양을 경량 렌더링하고,
 * 편집 가능 폭·단 수·총 사용 폭·검증 사유를 요약한다.
 */
import * as React from 'react';
import { Label } from '@publix/ui';
import { LayoutDocument, LayoutProvider, useLayoutContext, type DocumentData } from 'layout-element/react';
import { useEditorFeatures } from '../features/features-context';
import { TEXT_PREVIEW_PAGE_HEIGHT, TEXT_PREVIEW_PAGE_WIDTH } from './page-add-spec';

const PAGE_PREVIEW_WIDTH = 400;
const PAGE_PREVIEW_HEIGHT = 500;
const PAGE_PREVIEW_PADDING = 16;
const MM_TO_PX = 3.7795275591;

/** {@link PageAddPreview} props. */
export type PageAddPreviewProps = {
  /** 미리보기 문서. 사양이 유효하지 않으면 null. */
  previewPageData: DocumentData | null;
  /** 텍스트 스타일 탭 미리보기 여부. */
  isTextPreview?: boolean;
  /** 텍스트 스타일 미리보기 문서. */
  textPreviewData?: DocumentData | null;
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

const ReadyTextPreview = ({ data }: { data: DocumentData }): React.ReactElement => {
  const { ready } = useLayoutContext();
  if (!ready) {
    return <span className="text-sm text-muted-foreground">불러오는 중...</span>;
  }
  return (
    <div
      style={{
        boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
        width: `${TEXT_PREVIEW_PAGE_WIDTH}mm`,
        height: `${TEXT_PREVIEW_PAGE_HEIGHT}mm`,
        overflow: 'hidden',
      }}
    >
      <LayoutDocument data={data} />
    </div>
  );
};

const ReadyPagePreview = ({
  data,
  bleedGuideVisible,
}: {
  data: DocumentData;
  bleedGuideVisible: boolean;
}): React.ReactElement => {
  const { ready } = useLayoutContext();
  const page = data.pages?.[0];
  const pageWidth = page?.width ?? data.width ?? 210;
  const pageHeight = page?.height ?? data.height ?? 297;
  const bleedLeft = bleedGuideVisible ? Math.max(0, page?.bleedLeft ?? 0) : 0;
  const bleedRight = bleedGuideVisible ? Math.max(0, page?.bleedRight ?? 0) : 0;
  const bleedTop = bleedGuideVisible ? Math.max(0, page?.bleedTop ?? 0) : 0;
  const bleedBottom = bleedGuideVisible ? Math.max(0, page?.bleedBottom ?? 0) : 0;

  const scale = React.useMemo(() => {
    const maxW = PAGE_PREVIEW_WIDTH - PAGE_PREVIEW_PADDING * 2;
    const maxH = PAGE_PREVIEW_HEIGHT - PAGE_PREVIEW_PADDING * 2;
    const totalW = Math.max(1, pageWidth + bleedLeft + bleedRight);
    const totalH = Math.max(1, pageHeight + bleedTop + bleedBottom);
    return Math.max(0.05, Math.min(maxW / (totalW * MM_TO_PX), maxH / (totalH * MM_TO_PX)));
  }, [pageWidth, pageHeight, bleedLeft, bleedRight, bleedTop, bleedBottom]);

  const singlePageData = React.useMemo(
    () => ({ ...data, spreadPages: 1, pageStart: 'left' as const }),
    [data],
  );

  if (!ready) {
    return <span className="text-sm text-muted-foreground">불러오는 중...</span>;
  }

  return (
    <div
      style={{
        boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
        width: `${pageWidth * scale}mm`,
        height: `${pageHeight * scale}mm`,
        overflow: bleedGuideVisible ? 'visible' : 'hidden',
      }}
    >
      <div
        style={{
          width: `${pageWidth}mm`,
          height: `${pageHeight}mm`,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      >
        <LayoutDocument data={singlePageData} visibleGuide bleedGuideVisible={bleedGuideVisible} />
      </div>
    </div>
  );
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
  isTextPreview = false,
  textPreviewData,
  editableWidth,
  columnCount,
  totalUsedWidth,
  validationError,
  helperNote,
}: PageAddPreviewProps): React.ReactElement => {
  const { bleed: bleedEnabled } = useEditorFeatures();

  if (isTextPreview && textPreviewData) {
    return (
      <div className="flex flex-col gap-2" data-testid="page-dialog-text-preview">
        <Label className="text-sm font-medium">미리보기</Label>
        <div className="rounded border bg-muted/50 p-3 flex items-center justify-center overflow-auto h-130">
          <LayoutProvider>
            <ReadyTextPreview data={textPreviewData} />
          </LayoutProvider>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-testid="page-dialog-preview">
      <Label className="text-sm font-medium">미리보기</Label>
      <div className="rounded border bg-muted/50 p-3 flex items-center justify-center overflow-auto h-130">
        {previewPageData ? (
          <LayoutProvider>
            <ReadyPagePreview data={previewPageData} bleedGuideVisible={bleedEnabled} />
          </LayoutProvider>
        ) : (
          <span className="text-sm text-muted-foreground">규격을 설정하세요</span>
        )}
      </div>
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
