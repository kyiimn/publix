import type { IndexPageRangeType } from 'layout-element/react';

export const PAGE_RANGE_OPTIONS: readonly { value: IndexPageRangeType; label: string }[] = [
  { value: 'currentPage', label: '현재 페이지' },
  { value: 'toNextStyleChange', label: '다음 스타일 변경까지' },
  { value: 'toNextUseOfStyle', label: '지정 스타일 다음 사용까지' },
  { value: 'toEndOfStory', label: '스토리 끝까지' },
  { value: 'toEndOfDocument', label: '문서 끝까지' },
  { value: 'toEndOfSection', label: '섹션 끝까지' },
  { value: 'forNextParagraphs', label: '다음 N개 단락' },
  { value: 'forNextPages', label: '다음 N페이지' },
  { value: 'suppressPageNumber', label: '페이지 번호 표시 안 함' },
];
