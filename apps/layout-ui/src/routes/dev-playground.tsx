import * as React from 'react';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { LayoutEditor } from '@/components/editor/layout-editor';
import { UnitProvider } from '@/contexts/unit-context';
import type { DocumentData } from 'layout-element/react';

/**
 * 개발 전용 플레이그라운드 라우트.
 *
 * - 인증 없이 접근 가능 (beforeLoad에서 리다이렉트하지 않음)
 * - 프로덕션 빌드에서는 접근 불가 (beforeLoad에서 리다이렉트)
 * - LayoutEditor의 테두리 설정 등 UI 기능을 독립적으로 테스트하기 위함
 */
export const Route = createFileRoute('/dev-playground')({
  beforeLoad: () => {
    if (!import.meta.env.DEV) {
      throw redirect({ to: '/' });
    }
  },
  component: DevPlaygroundPage,
});

/** 테두리 테스트용 샘플 문서 데이터 */
const SAMPLE_DOCUMENT: DocumentData = {
  id: 'dev-playground',
  width: 210,
  height: 297,
  paddingTop: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  paddingRight: 10,
  columns: 3,
  gap: 5,
  paragraphStyle: { lineGap: 1.5 },
  textStyle: { fontSize: 4 },
  children: [
    {
      id: 'box-1',
      type: 'box',
      left: 0,
      top: 0,
      width: 3,
      height: 8,
      borderTopWidth: 0.5,
      borderRightWidth: 0.5,
      borderBottomWidth: 0.5,
      borderLeftWidth: 0.5,
      borderStyle: 'solid',
      borderColor: 'BLACK',
      paddingTop: 2,
      paddingRight: 2,
      paddingBottom: 2,
      paddingLeft: 2,
      role: 'none',
      zIndex: 0,
      priority: 0,
      children: {
        type: 'paragraph',
        id: 'para-1',
        content: '테두리 테스트 박스',
        column: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.5 },
        textStyle: { fontSize: 4 },
      },
    },
    {
      id: 'box-2',
      type: 'box',
      left: 0,
      top: 9,
      width: 3,
      height: 8,
      paddingTop: 2,
      paddingRight: 2,
      paddingBottom: 2,
      paddingLeft: 2,
      role: 'none',
      zIndex: 0,
      priority: 0,
      children: {
        type: 'paragraph',
        id: 'para-2',
        content: '테두리 없는 박스',
        column: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.5 },
        textStyle: { fontSize: 4 },
      },
    },
    {
      id: 'box-3',
      type: 'box',
      left: 0,
      top: 18,
      width: 3,
      height: 8,
      borderTopWidth: 0.3,
      borderRightWidth: 0,
      borderBottomWidth: 0.3,
      borderLeftWidth: 0,
      borderStyle: 'dashed',
      borderColor: 'BLACK',
      paddingTop: 2,
      paddingRight: 2,
      paddingBottom: 2,
      paddingLeft: 2,
      role: 'none',
      zIndex: 0,
      priority: 0,
      children: {
        type: 'paragraph',
        id: 'para-3',
        content: '점선 테두리 (상/하만)',
        column: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.5 },
        textStyle: { fontSize: 4 },
      },
    },
  ],
};

function DevPlaygroundPage(): React.ReactElement {
  const [isDirty, setIsDirty] = React.useState(false);

  return (
    <UnitProvider companyUid="">
      <div className="flex h-svh overflow-hidden">
        <SidebarProvider>
        <TooltipProvider>
          <div className="flex w-full h-full flex-col">
            <div className="flex items-center gap-2 bg-muted/50 px-4 py-1.5 text-xs text-muted-foreground">
              <span className="font-medium text-warning">DEV</span>
              <span>플레이그라운드 — 테두리 및 레이아웃 편집 테스트</span>
              {isDirty && <span className="text-destructive">(수정됨)</span>}
            </div>
            <div className="min-h-0 flex-1">
              <LayoutEditor
                initialDocumentData={SAMPLE_DOCUMENT}
                onDirtyChange={(): void => setIsDirty(true)}
                role="layout"
              />
            </div>
          </div>
        </TooltipProvider>
      </SidebarProvider>
      </div>
    </UnitProvider>
  );
}