import { fetchApi } from '@publix/core';
import type { PagePatternResponse } from '@publix/cts-dto';
import {
  BUILTIN_PANELS,
  INFO_PANEL_KEY,
  type PanelRegistration,
  type LayoutEditorRole,
  type SavePatternRequest,
} from '@publix/layout-editor';
import { Image as ImageIcon, LayoutTemplate, Megaphone, Newspaper } from 'lucide-react';
import { ArticlePane } from './article-pane';
import { ImagePane } from './image-pane';
import { AdPane } from './ad-pane';
import { PagePatternPane } from './page-pattern-pane';

/** 호스트(desk 도메인) 패널 등록 — 기사/화상/패턴/광고. */
export const HOST_PANELS: readonly PanelRegistration[] = [
  { key: 'article', label: '기사', icon: Newspaper, component: ArticlePane },
  { key: 'image', label: '화상', icon: ImageIcon, component: ImagePane },
  { key: 'pattern', label: '패턴', icon: LayoutTemplate, component: PagePatternPane },
  { key: 'ad', label: '광고', icon: Megaphone, component: AdPane },
];

/** 광고지면편집에 노출하는 패널 키. */
const AD_PANEL_KEYS: readonly string[] = [INFO_PANEL_KEY, 'page', 'ad'];

/**
 * 역할별 사이드바 탭 노출표 — 현행 role별 노출·순서를 재현한다.
 *
 * - `'ad'`: [info, page, ad] (광고지면편집)
 * - 그 외(`layout`/`template`/`header`): [info, page, frame, frame-props, style, preflight, index, cross-references, article, image, pattern, ad]
 *
 * @param role - LayoutEditor 역할
 * @returns 사이드바 `panels` prop에 전달할 조립 목록
 * @example
 * ```ts
 * buildEditorPanels('ad');     // → [info, page, ad]
 * buildEditorPanels('layout'); // → [info, page, frame, frame-props, style, preflight, index, cross-references, article, image, pattern, ad]
 * ```
 */
export const buildEditorPanels = (role: LayoutEditorRole): PanelRegistration[] => {
  // CTS (NEWSPAPER_PROFILE) never uses the book panel; exclude it even from the raw array.
  const all = [...BUILTIN_PANELS, ...HOST_PANELS].filter((panel) => panel.key !== 'book');
  if (role === 'ad') return all.filter((panel) => AD_PANEL_KEYS.includes(panel.key));
  return all;
};

/**
 * 역할별 사이드바 기본 활성 탭 — 현행 role별 기본 탭을 재현한다.
 *
 * - `'ad'`: `'ad'` (광고)
 * - 그 외(`layout`/`template`/`header`): `'article'` (기사)
 *
 * @param role - LayoutEditor 역할
 * @returns 기본 활성 탭 키 (저장된 `sidebarTab`이 없을 때 사용)
 * @example
 * ```ts
 * buildDefaultSidebarTab('ad');     // → 'ad'
 * buildDefaultSidebarTab('layout'); // → 'article'
 * ```
 */
export const buildDefaultSidebarTab = (role: LayoutEditorRole): string =>
  role === 'ad' ? 'ad' : 'article';

/**
 * 호스트(신문 매체 스코프)의 요소/스타일 패턴 저장 API(`/editor/page-pattern`)를 호출한다.
 *
 * `@publix/layout-editor`는 `mediaUid`를 알지 못하므로, 호스트 라우트가 이 함수로
 * `onSavePattern` 콜백을 조립해 `LayoutEditor`에 주입한다.
 *
 * @param mediaUid - 패턴을 귀속할 매체 UID (없으면 no-op)
 * @param request - 정규화된 패턴 저장 요청 (`ELEMENT` | `TEXTSTYLE`)
 * @returns 저장 완료 시 resolve
 * @throws API 요청 실패 시 에러 전파
 */
export const savePagePatternForMedia = async (
  mediaUid: string | undefined,
  request: SavePatternRequest,
): Promise<void> => {
  if (!mediaUid) return;
  await fetchApi<PagePatternResponse>('/editor/page-pattern', {
    method: 'POST',
    body: JSON.stringify({
      mediaUid,
      type: request.type,
      title: request.title,
      ...(request.description ? { description: request.description } : {}),
      ...(request.type === 'ELEMENT' ? { position: request.position } : {}),
      pageData: request.pageData,
    }),
  });
};
