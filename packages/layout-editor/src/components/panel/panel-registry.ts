import * as React from 'react';
import type { DocumentData } from 'layout-element/react';
import { BookOpen, ClipboardCheck, Files, Info, Layers, Link2, ListTree, SlidersHorizontal, Type } from 'lucide-react';
import { BookPane, CrossReferencesPane, IndexPane } from '../pane';

/** 등록 패널이 받는 범용 props — 컨텍스트(EditManager/Units/Features 및 호스트 컨텍스트)는 Provider로 공급된다. */
export type PanelSlotProps = {
  /** 현재 문서 데이터 — 패턴 미리보기 등 표시 목적 (편집마다 갱신되는 참조). */
  pageData?: DocumentData;
  /** 사이드바 열림 여부. */
  sidebarOpen: boolean;
};

/** 사이드바 탭으로 등록할 패널. */
export type PanelRegistration = {
  /** 탭 키 — 저장된 metadata `sidebarTab`와 매칭 (문자열). */
  key: string;
  /** 탭 라벨. */
  label: string;
  /** 탭 아이콘 (선택). */
  icon?: React.ComponentType<{ className?: string }>;
  /** 패널 본체 — 활성 탭에서 렌더된다. */
  component: React.ComponentType<PanelSlotProps>;
};

/**
 * 내장 page/frame 패널은 사이드바가 `component` 대신 pass-through
 * props(pagePane/frameTreePane)로 렌더하므로 이 마커는 실제로 호출되지 않는다.
 *
 * @returns 없음 — 호출 시 빈 렌더 (방어용 마커)
 */
const builtinPassThroughMarker = (): React.ReactElement | null => null;

/** 맨 앞에 놓이지만 보조 정보라 폴백 기본 탭으로는 쓰지 않는 패널 키. */
export const INFO_PANEL_KEY = 'info';

/**
 * 패키지 내장 패널 등록 — 배열 순서가 탭 순서이며 정보(info)가 맨 앞이다.
 * 호스트는 이 목록과 자기 패널을 조립해 `panels` prop으로 전달한다.
 * `builtinPassThroughMarker`로 등록된 key는 사이드바가 component 대신 pass-through
 * props(infoPane/pagePane/frameTreePane 등)로 렌더한다(내부 계약).
 */
export const BUILTIN_PANELS: readonly PanelRegistration[] = [
  { key: INFO_PANEL_KEY, label: '정보', icon: Info, component: builtinPassThroughMarker },
  { key: 'page', label: '페이지', icon: Files, component: builtinPassThroughMarker },
  { key: 'frame', label: '프레임', icon: Layers, component: builtinPassThroughMarker },
  { key: 'frame-props', label: '속성', icon: SlidersHorizontal, component: builtinPassThroughMarker },
  { key: 'style', label: '스타일', icon: Type, component: builtinPassThroughMarker },
  { key: 'preflight', label: '검수', icon: ClipboardCheck, component: builtinPassThroughMarker },
  { key: 'index', label: '색인', icon: ListTree, component: IndexPane },
  { key: 'cross-references', label: '상호 참조', icon: Link2, component: CrossReferencesPane },
  { key: 'book', label: '북', icon: BookOpen, component: BookPane },
];
