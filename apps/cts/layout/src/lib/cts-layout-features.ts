import { NEWSPAPER_PROFILE, type LayoutEditorFeatures } from '@publix/layout-editor';

/**
 * CTS(신문편집) 공통 편집기 피처 집합.
 *
 * 신문편집 프로파일을 그대로 사용한다 — DTP 전용 기능(멀티 페이지·걸침·재단 여백·
 * 마스터 페이지·눈금자/가이드·정렬/분배·직선 도구·목록·찾기/바꾸기·표 자동 확장/분할·
 * 목차·각주·색인·상호 참조·북 패널)과 인앱 스타일·색상 편집, 데이터 병합까지 모두 OFF.
 */
export const CTS_LAYOUT_FEATURES: LayoutEditorFeatures = NEWSPAPER_PROFILE;
