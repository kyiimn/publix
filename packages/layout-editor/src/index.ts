/**
 * @publix/layout-editor — 지면 편집기 공유 패키지.
 *
 * layout-element 엔진 위에 구축된 React 편집기 컴포넌트(LayoutEditor), 훅,
 * 조판 단위 변환, 편집기 메타데이터, 레이아웃 세션(MCP 에이전트) 클라이언트를
 * 단일 배럴로 공개한다. 소비 앱은 `configureApi`(origin)와 리소스 로더 등록,
 * 사이드바 패널 조립(`panels`)과 `resolvePlaceGunItem`을 제공한다.
 *
 * @module @publix/layout-editor
 */

// ── Editor components (LayoutEditor + popover/pane/ribbon 트리) ─────────────
export * from './components';

// ── Editor hooks ────────────────────────────────────────────────────────────
export * from './hooks/use-editor-history';
export * from './hooks/use-web-mcp';
export * from './hooks/use-editor-zoom';
export * from './hooks/use-page-focus';
export * from './hooks/use-page-mount-manager';
export * from './hooks/use-editor-clipboard';
export * from './hooks/use-editor-selection-style';
export * from './hooks/use-lockup-actions';
export * from './hooks/use-editor-table-actions';
export * from './hooks/use-editor-dialog-handlers';
export * from './hooks/use-editor-keyboard';
export * from './hooks/use-toolbar-scroll-compensation';
export * from './hooks/use-shortcut-metric-steps';
export * from './hooks/use-editor-context-menu';
export * from './hooks/use-insert-context-menu';
export * from './hooks/use-find-replace';
export * from './hooks/build-role-menu-items';

// ── Lib ─────────────────────────────────────────────────────────────────────
export * from './lib/book-document-status';
export * from './lib/book-sync-options';
export * from './lib/data-merge';
export * from './lib/units';
export * from './lib/editor-metadata';
export * from './lib/editor-resources';
export * from './lib/layout-agent-executor';
export * from './lib/layout-session-client';
export * from './lib/layout-session-policy';
export * from './lib/place-gun-source-error';
export * from './lib/preflight';
export * from './lib/web-mcp-types';
export * from './lib/web-mcp-bridge';

// ── Contexts ─────────────────────────────────────────────────────────────────
export * from './contexts/book-context';
export * from './hooks/use-book-runtime-context';
export * from './contexts/edit-manager-context';
export * from './contexts/unit-context';
