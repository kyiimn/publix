import * as React from 'react';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { SidebarProvider, TooltipProvider } from '@publix/ui';
import { LayoutEditor } from '@publix/layout-editor';
import { buildEditorPanels, buildDefaultSidebarTab } from '@/components/panels';
import { UnitProvider } from '@publix/layout-editor';
import { registerDevResourceFallbacks } from '@/lib/layout-loader';
import { normalizeDocumentData } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';

/**
 * 개발 전용 플레이그라운드 라우트.
 *
 * - 인증 없이 접근 가능 (beforeLoad에서 리다이렉트하지 않음)
 * - 프로덕션 빌드에서는 접근 불가 (beforeLoad에서 리다이렉트)
 * - LayoutEditor의 테두리 설정·스프레드 가상화 등 UI 기능을 독립적으로 테스트하기 위함
 */
export const Route = createFileRoute('/dev-playground')({
  beforeLoad: () => {
    if (!import.meta.env.DEV) {
      throw redirect({ to: '/' });
    }
    // 백엔드/인증 없는 개발 환경 우회 — API 우선, 실패 시 정적 폴백으로 자원을 로드한다.
    // 모듈 스코프에서는 안 된다: routeTree가 라우트를 정적 import하므로 모듈 바디가
    // main.tsx의 registerLayoutLoaders()보다 먼저 실행되어 덮어써진다. beforeLoad는
    // 라우트 진입 시점(시작 등록 이후, 컴포넌트 마운트 이전)에 실행된다.
    registerDevResourceFallbacks();
  },
  component: DevPlaygroundPage,
});

/** 테두리 테스트용 샘플 문서 데이터 */
const SAMPLE_PAGE: DocumentData = normalizeDocumentData({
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
      id: 'frame-1',
      type: 'frame',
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
        type: 'text-frame',
        id: 'para-1',
        content: '테두리 테스트 프레임',
        column: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.5 },
        textStyle: { fontSize: 4 },
      },
    },
    {
      id: 'frame-2',
      type: 'frame',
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
        type: 'text-frame',
        id: 'para-2',
        content: '테두리 없는 프레임',
        column: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.5 },
        textStyle: { fontSize: 4 },
      },
    },
    {
      id: 'frame-3',
      type: 'frame',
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
        type: 'text-frame',
        id: 'para-3',
        content: '점선 테두리 (상/하만)',
        column: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.5 },
        textStyle: { fontSize: 4 },
      },
    },
  ],
});

/** 스프레드 가상화 QA용 다중 페이지 샘플 — 200면, 2면 스프레드 (recto 시작). */
const VIRTUALIZATION_PAGE_COUNT = 200;

/** 가상화 샘플 문서 데이터 — 스크롤 마운트 교환·플레이스홀더·pin·reveal 관찰용 */
const VIRTUALIZATION_SAMPLE: DocumentData = normalizeDocumentData({
  id: 'dev-playground-virtualization',
  width: 210,
  height: 297,
  paddingTop: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  paddingRight: 10,
  columns: 3,
  gap: 5,
  spreadPages: 2,
  pageStart: 'right',
  paragraphStyle: { lineGap: 1.5 },
  textStyle: { fontSize: 4 },
  pages: Array.from({ length: VIRTUALIZATION_PAGE_COUNT }, (_, index) => ({
    id: `vpage-${index}`,
    pageNumber: index + 1,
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
        id: `vpage-${index}-frame`,
        type: 'frame',
        left: 0,
        top: 0,
        width: 3,
        height: 8,
        role: 'none',
        zIndex: 0,
        priority: 0,
        children: {
          type: 'text-frame',
          id: `vpage-${index}-para`,
          content: `${index + 1}면 — 스프레드 가상화 검증 문단입니다. 스크롤로 마운트/언마운트를 관찰하세요.`,
          column: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
        },
      },
    ],
  })),
});

/** 프레임 트리 QA용 샘플 — 중첩 컨테이너·lockup·걸침·역할/잠금 밴드. */
const FRAME_TREE_SAMPLE: DocumentData = normalizeDocumentData({
  id: 'dev-playground-frame-tree',
  width: 210,
  height: 297,
  spreadPages: 2,
  pageStart: 'left',
  paddingTop: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  paddingRight: 10,
  columns: 3,
  gap: 5,
  paragraphStyle: { lineGap: 1.5 },
  textStyle: { fontSize: 4 },
  pages: [
    {
      id: 'ft-page-1',
      pageNumber: 1,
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
          id: 'ft-box',
          type: 'frame',
          left: 0,
          top: 0,
          width: 3,
          height: 6,
          role: 'group-article',
          zIndex: 3,
          children: [
            {
              id: 'ft-box-a',
              type: 'frame',
              left: 0,
              top: 0,
              width: 3,
              height: 2,
              role: 'body',
              zIndex: 1,
              children: {
                type: 'text-frame',
                id: 'ft-box-a-para',
                content: '컨테이너 자식 A',
                column: 3,
                gap: 0,
                paragraphStyle: {},
                textStyle: { fontSize: 4 },
              },
            },
            {
              id: 'ft-box-b',
              type: 'frame',
              left: 0,
              top: 2,
              width: 3,
              height: 2,
              role: 'caption',
              zIndex: 0,
              children: {
                type: 'text-frame',
                id: 'ft-box-b-para',
                content: '컨테이너 자식 B',
                column: 3,
                gap: 0,
                paragraphStyle: {},
                textStyle: { fontSize: 4 },
              },
            },
          ],
        },
        {
          id: 'ft-lk-a',
          type: 'frame',
          left: 0,
          top: 7,
          width: 1,
          height: 2,
          zIndex: 6,
          lockupId: 'ft-lockup',
          children: {
            type: 'text-frame',
            id: 'ft-lk-a-para',
            content: '묶음 A',
            column: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: { fontSize: 4 },
          },
        },
        {
          id: 'ft-lk-b',
          type: 'frame',
          left: 1,
          top: 7,
          width: 1,
          height: 2,
          zIndex: 6,
          lockupId: 'ft-lockup',
          children: {
            type: 'text-frame',
            id: 'ft-lk-b-para',
            content: '묶음 B',
            column: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: { fontSize: 4 },
          },
        },
        {
          id: 'ft-span',
          type: 'frame',
          left: 0,
          top: 10,
          width: 3,
          height: 2,
          zIndex: 2,
          crossPage: { direction: 'next', destCount: 1, destWidth: 1 },
          children: {
            type: 'text-frame',
            id: 'ft-span-para',
            content: '2면으로 걸친 프레임',
            column: 3,
            gap: 0,
            paragraphStyle: {},
            textStyle: { fontSize: 4 },
          },
        },
        {
          id: 'ft-locked',
          type: 'frame',
          left: 0,
          top: 13,
          width: 1,
          height: 2,
          zIndex: 1,
          lock: true,
          role: 'body',
          children: {
            type: 'text-frame',
            id: 'ft-locked-para',
            content: '잠긴 프레임',
            column: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: { fontSize: 4 },
          },
        },
        {
          id: 'ft-ad',
          type: 'frame',
          left: 1,
          top: 13,
          width: 1,
          height: 2,
          role: 'ad',
          children: {
            type: 'text-frame',
            id: 'ft-ad-para',
            content: '광고 프레임',
            column: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: { fontSize: 4 },
          },
        },
        {
          id: 'ft-header',
          type: 'frame',
          left: 2,
          top: 13,
          width: 1,
          height: 2,
          role: 'header',
          children: {
            type: 'text-frame',
            id: 'ft-header-para',
            content: '면머리 프레임',
            column: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: { fontSize: 4 },
          },
        },
      ],
    },
    {
      id: 'ft-page-2',
      pageNumber: 2,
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
          id: 'ft-page-2-frame',
          type: 'frame',
          left: 0,
          top: 0,
          width: 3,
          height: 2,
          zIndex: 0,
          role: 'body',
          children: {
            type: 'text-frame',
            id: 'ft-page-2-para',
            content: '2면 본문',
            column: 3,
            gap: 0,
            paragraphStyle: {},
            textStyle: { fontSize: 4 },
          },
        },
      ],
    },
  ],
  lockups: [{ uid: 'ft-lockup', parentId: 'ft-page-1', memberIds: ['ft-lk-a', 'ft-lk-b'] }],
});

type PlaygroundSample = 'border' | 'virtualization' | 'frameTree';

function DevPlaygroundPage(): React.ReactElement {
  const [isDirty, setIsDirty] = React.useState(false);
  const [sample, setSample] = React.useState<PlaygroundSample>('border');

  return (
    <UnitProvider companyUid="">
      <div className="flex h-svh overflow-hidden">
        <SidebarProvider>
        <TooltipProvider>
          <div className="flex w-full h-full flex-col">
            <div className="flex items-center gap-2 bg-muted/50 px-4 py-1.5 text-xs text-muted-foreground">
              <span className="font-medium text-warning">DEV</span>
              <span>플레이그라운드 — 테두리·스프레드 가상화 테스트</span>
              {isDirty && <span className="text-destructive">(수정됨)</span>}
              <div className="ml-auto flex items-center gap-1">
                {(['border', 'virtualization', 'frameTree'] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={(): void => setSample(key)}
                    className={sample === key
                      ? 'rounded bg-foreground/10 px-2 py-0.5 font-medium text-foreground'
                      : 'rounded px-2 py-0.5 hover:bg-foreground/5'}
                  >
                    {key === 'border' ? '테두리 샘플' : key === 'virtualization' ? '스프레드 가상화 (200면)' : '프레임 트리'}
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1">
              <LayoutEditor
                initialPageData={sample === 'border' ? SAMPLE_PAGE : sample === 'virtualization' ? VIRTUALIZATION_SAMPLE : FRAME_TREE_SAMPLE}
                onDirtyChange={(): void => setIsDirty(true)}
                role="layout"
                panels={buildEditorPanels('layout')}
                defaultSidebarTab={buildDefaultSidebarTab('layout')}
              />
            </div>
          </div>
        </TooltipProvider>
      </SidebarProvider>
      </div>
    </UnitProvider>
  );
}