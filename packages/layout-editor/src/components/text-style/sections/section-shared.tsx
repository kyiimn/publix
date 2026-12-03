import * as React from 'react';
import { cmykToHex } from '@publix/ui';
import type { ColorOption } from '../text-style';

export const NULL_VALUE = '__null__';
export const INHERIT_COLOR_VALUE = '__inherit__';

export const FONT_STYLE_OPTIONS: ReadonlyArray<{ value: 'normal' | 'italic'; label: string }> = [
  { value: 'normal', label: '보통' },
  { value: 'italic', label: '이탤릭' },
];

export const BOOLEAN_TOGGLE_OPTIONS: ReadonlyArray<{ value: 'false' | 'true'; label: string }> = [
  { value: 'false', label: '없음' },
  { value: 'true', label: '켬' },
];

export const FieldLabel = ({
  label,
  htmlFor,
  className,
}: {
  label: string;
  htmlFor?: string;
  className?: string;
}): React.ReactElement => (
  <label
    htmlFor={htmlFor}
    className={`text-xs text-right text-muted-foreground shrink-0 whitespace-nowrap ${className ?? ''}`}
  >
    {label}
  </label>
);

export const ColorSwatchLabel = ({
  name,
  colorOptions,
}: {
  name: string;
  colorOptions: ColorOption[];
}): React.ReactElement => {
  const matched = colorOptions.find((c) => c.name === name);
  if (!matched) return <span className="truncate">{name}</span>;
  return (
    <span className="flex items-center gap-1.5 min-w-0">
      <span
        className="inline-block size-3 shrink-0 border border-border"
        style={{ backgroundColor: cmykToHex(matched.cyan, matched.magenta, matched.yellow, matched.black) }}
      />
      <span className="truncate">{matched.name}</span>
    </span>
  );
};

export type SectionLayoutMode = 'form' | 'compact';

export type CommonSectionProps = {
  disabled?: boolean;
  allowUnset?: boolean;
  layout?: SectionLayoutMode;
  idPrefix: string;
  fieldErrors?: Record<string, string[]>;
};
