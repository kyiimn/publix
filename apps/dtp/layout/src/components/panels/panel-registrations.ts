import {
  BUILTIN_PANELS,
  type LayoutEditorRole,
  type PanelRegistration,
} from '@publix/layout-editor';
import { Image as ImageIcon, Newspaper } from 'lucide-react';
import { ArticlePane } from './article-pane';
import { AssetPane } from './image-pane';

/**
 * 호스트(DTP 도메인) 사이드바 패널 등록 — 기사/화상.
 *
 * 신문(CTS)의 패턴/광고가 없고, DTP 프로파일에는 북 패널이 내장되어 있다.
 */
export const HOST_PANELS: readonly PanelRegistration[] = [
  { key: 'article', label: '기사', icon: Newspaper, component: ArticlePane },
  { key: 'image', label: '화상', icon: ImageIcon, component: AssetPane },
];

/**
 * 역할별 사이드바 패널을 조립한다.
 *
 * DTP(`DTP_PROFILE`)는 북 패널을 사용하므로 내장 목록에서 제외하지 않는다 —
 * `BUILTIN_PANELS` 전부와 호스트 패널(기사/화상)을 그대로 합친다.
 *
 * @param role - LayoutEditor 역할 (DTP는 역할별 차이가 없어 무시된다).
 * @returns 사이드바 `panels` prop에 전달할 조립 목록.
 * @throws 없음.
 * @example
 * ```ts
 * buildEditorPanels('layout'); // → [...BUILTIN_PANELS, 기사, 화상]
 * ```
 */
export const buildEditorPanels = (role: LayoutEditorRole): PanelRegistration[] => [
  ...BUILTIN_PANELS,
  ...HOST_PANELS,
];

/**
 * 사이드바 기본 활성 탭 키를 반환한다.
 *
 * DTP는 역할별 탭 차이가 없으므로 항상 `'article'`(기사)을 반환한다.
 *
 * @param role - LayoutEditor 역할 (DTP는 역할별 차이가 없어 무시된다).
 * @returns 기본 활성 탭 키 (저장된 `sidebarTab`이 없을 때 사용).
 * @throws 없음.
 * @example
 * ```ts
 * buildDefaultSidebarTab('layout'); // → 'article'
 * ```
 */
export const buildDefaultSidebarTab = (role: LayoutEditorRole): string => 'article';

const TEMPLATE_EDITOR_EXCLUDED_PANEL_KEYS: readonly string[] = ['book'];

/**
 * 문서 템플릿 작성 화면용 사이드바 패널 — 내장 패널 중 book 제외.
 * 템플릿은 Edition/Document/Book 스코프가 없으므로 호스트 패널(기사·화상)은 포함하지 않는다.
 *
 * @returns 문서 템플릿 작성 캔버스의 `panels` prop 목록.
 * @throws 없음.
 * @example
 * ```ts
 * buildTemplateEditorPanels(); // → [...BUILTIN_PANELS without book]
 * ```
 */
export const buildTemplateEditorPanels = (): PanelRegistration[] =>
  BUILTIN_PANELS.filter((panel) => !TEMPLATE_EDITOR_EXCLUDED_PANEL_KEYS.includes(panel.key));

/**
 * 문서 템플릿 작성 화면의 기본 활성 탭 키를 반환한다.
 *
 * @returns 기본 활성 탭 키 (`'page'`).
 * @throws 없음.
 * @example
 * ```ts
 * buildTemplateEditorDefaultTab(); // → 'page'
 * ```
 */
export const buildTemplateEditorDefaultTab = (): string => 'page';
