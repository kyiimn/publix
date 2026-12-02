import { Separator } from '@publix/ui';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';

const FONT_WEIGHT_LABELS: Record<number, string> = {
  400: '400 (Regular)',
  500: '500 (Medium)',
  600: '600 (SemiBold)',
  700: '700 (Bold)',
  800: '800 (ExtraBold)',
  900: '900 (Black)',
};

const TEXT_ALIGN_LABELS: Record<string, string> = {
  left: '왼쪽',
  right: '오른쪽',
  center: '가운데',
  justify: '양쪽',
};

const VERTICAL_ALIGN_LABELS: Record<string, string> = {
  top: '위',
  center: '가운데',
  bottom: '아래',
  justify: '균등',
};

const formatPercent = (value: number | undefined): string =>
  value != null ? `${(value * 100).toFixed(0)}%` : '-';

const formatMm = (value: number | undefined): string =>
  value != null ? `${value}mm` : '-';

const formatLabel = (value: string | undefined, labels: Record<string, string>): string =>
  value != null ? (labels[value] ?? value) : '-';

type BriefingRowProps = {
  label: string;
  value: string;
};

function BriefingRow({ label, value }: BriefingRowProps): React.ReactElement {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="text-right font-mono text-foreground">{value}</span>
    </div>
  );
}

export type CombinedStyle = Partial<TextStyle> & Partial<ParagraphStyle>;

interface TextStyleBriefingProps {
  textStyle: CombinedStyle;
}

/**
 * 텍스트/문단 스타일 데이터를 사람이 읽을 수 있는 요약 표로 렌더링한다.
 * 실제 렌더링 미리보기가 아니라 값 브리핑이다.
 *
 * @param props - textStyle (글자+문단 스타일 병합 객체)
 * @returns 브리핑 엘리먼트
 * @throws 이 컴포넌트는 예외를 발생시키지 않습니다.
 *
 * @example
 * <TextStyleBriefing textStyle={{ ...textStyle, ...paragraphStyle }} />
 */
export function TextStyleBriefing({ textStyle }: TextStyleBriefingProps): React.ReactElement {
  const lineHeightMm = textStyle.fontSize != null && textStyle.lineGap != null
    ? textStyle.fontSize * textStyle.lineGap
    : null;

  return (
    <>
      <BriefingRow label="글꼴" value={textStyle.fontFamily ?? '-'} />
      <BriefingRow label="굵기" value={formatLabel(
        textStyle.fontWeight != null ? String(textStyle.fontWeight) : undefined,
        FONT_WEIGHT_LABELS,
      )} />
      <BriefingRow label="스타일" value={textStyle.fontStyle ?? '-'} />
      <BriefingRow label="글자크기" value={formatMm(textStyle.fontSize)} />
      <BriefingRow label="장평" value={formatPercent(textStyle.widthRatio)} />
      <BriefingRow label="자간" value={formatPercent(textStyle.letterSpacing)} />
      <BriefingRow label="공백비율" value={formatPercent(textStyle.spaceRatio)} />
      <BriefingRow label="색상" value={textStyle.color ?? '-'} />
      <Separator className="my-1" />
      <BriefingRow label="행간" value={formatPercent(textStyle.lineGap)} />
      <BriefingRow label="좌측 들여쓰기" value={formatMm(textStyle.leftIndent)} />
      <BriefingRow label="우측 들여쓰기" value={formatMm(textStyle.rightIndent)} />
      <BriefingRow label="첫 줄 들여쓰기" value={formatMm(textStyle.firstLineIndent)} />
      <BriefingRow label="행높이" value={lineHeightMm != null ? `${lineHeightMm.toFixed(1)}mm` : '-'} />
      <BriefingRow label="수평정렬" value={formatLabel(textStyle.textAlign, TEXT_ALIGN_LABELS)} />
      <BriefingRow label="수직정렬" value={formatLabel(textStyle.verticalAlign, VERTICAL_ALIGN_LABELS)} />
    </>
  );
}