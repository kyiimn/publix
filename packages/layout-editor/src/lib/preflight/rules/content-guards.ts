import type {
  FrameData,
  ImageData,
  TableData,
  TextFrameData,
} from 'layout-element/react';

/**
 * 프레임 자식 콘텐츠가 텍스트 프레임(`text-frame`/`text`)인지 판별하는 타입 가드다.
 *
 * @param children - 프레임의 자식 콘텐츠 데이터
 * @returns 텍스트 프레임 데이터이면 true
 */
export const isTextFrameChild = (
  children: FrameData['children'],
): children is TextFrameData =>
  typeof children === 'object' &&
  children !== null &&
  !Array.isArray(children) &&
  (children.type === 'text-frame' || children.type === 'text');

/**
 * 프레임 자식 콘텐츠가 이미지(`image`)인지 판별하는 타입 가드다.
 *
 * @param children - 프레임의 자식 콘텐츠 데이터
 * @returns 이미지 데이터이면 true
 */
export const isImageChild = (
  children: FrameData['children'],
): children is ImageData =>
  typeof children === 'object' &&
  children !== null &&
  !Array.isArray(children) &&
  children.type === 'image';

/**
 * 프레임 자식 콘텐츠가 표(`table`)인지 판별하는 타입 가드다.
 *
 * @param children - 프레임의 자식 콘텐츠 데이터
 * @returns 표 데이터이면 true
 */
export const isTableChild = (
  children: FrameData['children'],
): children is TableData =>
  typeof children === 'object' &&
  children !== null &&
  !Array.isArray(children) &&
  children.type === 'table';
