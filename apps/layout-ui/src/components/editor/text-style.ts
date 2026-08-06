/**
 * 글자/문단 스타일 관련 타입과 기본값.
 * TextStyleDialog 컴포넌트와 LayoutEditor 모두 사용하는 공유 타입/상수를 제공한다.
 */
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import {
  DEFAULT_FONT_SIZE,
  DEFAULT_FONT_STYLE,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_SPACE_RATIO,
  DEFAULT_LETTER_SPACING,
  DEFAULT_WIDTH_RATIO,
  DEFAULT_INDENT,
  DEFAULT_LINE_GAP,
  DEFAULT_TEXT_ALIGN,
  DEFAULT_VERTICAL_ALIGN,
} from 'layout-element/react';

export type TextStyleSetting = Required<TextStyle>;
export type ParagraphStyleSetting = Required<ParagraphStyle>;

export const DEFAULT_TEXT_STYLE_SETTING: TextStyleSetting = {
  fontFamily: '',
  color: '',
  fontSize: DEFAULT_FONT_SIZE,
  fontWeight: DEFAULT_FONT_WEIGHT,
  fontStyle: DEFAULT_FONT_STYLE,
  letterSpacing: DEFAULT_LETTER_SPACING,
  widthRatio: DEFAULT_WIDTH_RATIO,
  spaceRatio: DEFAULT_SPACE_RATIO,
  indent: DEFAULT_INDENT,
};

export const DEFAULT_PARAGRAPH_STYLE_SETTING: ParagraphStyleSetting = {
  lineGap: DEFAULT_LINE_GAP,
  textAlign: DEFAULT_TEXT_ALIGN,
  verticalAlign: DEFAULT_VERTICAL_ALIGN,
};