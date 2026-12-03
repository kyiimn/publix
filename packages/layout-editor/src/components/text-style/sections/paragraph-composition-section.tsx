import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import {
  HangLineEndForcedIcon,
  HangLineEndNoneIcon,
  HangLineEndStandardIcon,
  HangLineStartNoneIcon,
  HangLineStartOnIcon,
  WordWrapIcon,
  WordWrapOffIcon,
} from '../../../icons';
import {
  extractHangingState,
  mergeHangingState,
  type PartialParagraphStyle,
} from '../text-style';
import { FieldLabel, NULL_VALUE, type CommonSectionProps } from './section-shared';

const LINE_END_OPTIONS = [
  { value: false, label: '없음', Icon: HangLineEndNoneIcon },
  { value: true, label: '표준', Icon: HangLineEndStandardIcon },
  { value: 'always' as const, label: '강제', Icon: HangLineEndForcedIcon },
] as const;

const LINE_START_OPTIONS = [
  { value: false, label: '없음', Icon: HangLineStartNoneIcon },
  { value: true, label: '켬', Icon: HangLineStartOnIcon },
] as const;

const WORD_WRAP_OPTIONS = [
  { value: false, label: '끔', Icon: WordWrapOffIcon },
  { value: true, label: '켬', Icon: WordWrapIcon },
] as const;

export type ParagraphCompositionSectionProps = CommonSectionProps & {
  paragraphStyle: PartialParagraphStyle;
  onParagraphStyleChange: (patch: PartialParagraphStyle) => void;
};

/**
 * 조판·금칙처리 섹션 — 행두걸침·행말걸침·워드랩.
 */
export const ParagraphCompositionSection = ({
  paragraphStyle: ps,
  onParagraphStyleChange,
  disabled = false,
  allowUnset = false,
  layout = 'form',
}: ParagraphCompositionSectionProps): React.ReactElement => {
  const hangingState = extractHangingState(ps.hangingPunctuation);
  const selectedLineStart = LINE_START_OPTIONS.find((o) => o.value === hangingState.lineStart);
  const selectedLineEnd = LINE_END_OPTIONS.find((o) => o.value === hangingState.lineEnd);
  const selectedWordWrap = WORD_WRAP_OPTIONS.find((o) => o.value === ps.wordWrap);

  const handleHangingLineStartChange = React.useCallback(
    (value: boolean | undefined) => {
      const current = extractHangingState(ps.hangingPunctuation);
      if (value === undefined) {
        onParagraphStyleChange({ hangingPunctuation: mergeHangingState(current.lineEnd, undefined) });
        return;
      }
      const newLineEnd = current.lineEnd === undefined ? false : current.lineEnd;
      onParagraphStyleChange({ hangingPunctuation: mergeHangingState(newLineEnd, value) ?? false });
    },
    [ps.hangingPunctuation, onParagraphStyleChange],
  );

  const handleHangingLineEndChange = React.useCallback(
    (value: boolean | 'always' | undefined) => {
      const current = extractHangingState(ps.hangingPunctuation);
      if (value === undefined) {
        onParagraphStyleChange({ hangingPunctuation: mergeHangingState(undefined, current.lineStart) });
        return;
      }
      const newLineStart = current.lineStart === undefined ? false : current.lineStart;
      onParagraphStyleChange({ hangingPunctuation: mergeHangingState(value, newLineStart) ?? false });
    },
    [ps.hangingPunctuation, onParagraphStyleChange],
  );

  const gridClass = layout === 'compact' ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2.5';

  return (
    <div className={gridClass}>
      {/* 행두걸침 */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="행두걸침" className="w-16" />
        <Select
          disabled={disabled}
          value={hangingState.lineStart === undefined ? NULL_VALUE : String(hangingState.lineStart)}
          onValueChange={(value): void => {
            if (value === NULL_VALUE || value === null) {
              handleHangingLineStartChange(undefined);
              return;
            }
            handleHangingLineStartChange(value === 'true');
          }}
        >
          <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
            <SelectValue>
              {selectedLineStart ? (
                <span className="flex items-center gap-1.5 min-w-0">
                  <selectedLineStart.Icon size={18} />
                  <span className="truncate">{selectedLineStart.label}</span>
                </span>
              ) : (
                '선택안함'
              )}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
            {LINE_START_OPTIONS.map((opt) => (
              <SelectItem key={String(opt.value)} value={String(opt.value)}>
                <span className="flex items-center gap-2">
                  <opt.Icon size={18} />
                  <span>{opt.label}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 행말걸침 */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="행말걸침" className="w-16" />
        <Select
          disabled={disabled}
          value={hangingState.lineEnd === undefined ? NULL_VALUE : String(hangingState.lineEnd)}
          onValueChange={(value): void => {
            if (value === NULL_VALUE || value === null) {
              handleHangingLineEndChange(undefined);
              return;
            }
            const next: boolean | 'always' =
              value === 'true' ? true : value === 'always' ? 'always' : false;
            handleHangingLineEndChange(next);
          }}
        >
          <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
            <SelectValue>
              {selectedLineEnd ? (
                <span className="flex items-center gap-1.5 min-w-0">
                  <selectedLineEnd.Icon size={18} />
                  <span className="truncate">{selectedLineEnd.label}</span>
                </span>
              ) : (
                '선택안함'
              )}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
            {LINE_END_OPTIONS.map((opt) => (
              <SelectItem key={String(opt.value)} value={String(opt.value)}>
                <span className="flex items-center gap-2">
                  <opt.Icon size={18} />
                  <span>{opt.label}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 워드랩 */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="워드랩" className="w-16" />
        <Select
          disabled={disabled}
          value={ps.wordWrap === undefined ? NULL_VALUE : String(ps.wordWrap)}
          onValueChange={(value): void => {
            if (value === NULL_VALUE || value === null) {
              onParagraphStyleChange({ wordWrap: undefined });
              return;
            }
            onParagraphStyleChange({ wordWrap: value === 'true' });
          }}
        >
          <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
            <SelectValue>
              {selectedWordWrap ? (
                <span className="flex items-center gap-1.5 min-w-0">
                  <selectedWordWrap.Icon size={16} />
                  <span className="truncate">{selectedWordWrap.label}</span>
                </span>
              ) : (
                '선택안함'
              )}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
            {WORD_WRAP_OPTIONS.map((opt) => (
              <SelectItem key={String(opt.value)} value={String(opt.value)}>
                <span className="flex items-center gap-2">
                  <opt.Icon size={16} />
                  <span>{opt.label}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
};
