import * as React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  RibbonGroup,
  RibbonLargeButton,
  RibbonLargeComboBox,
} from '@publix/ui';
import { Hash } from 'lucide-react';
import type { ParagraphStyle, TextVariableKind } from 'layout-element/react';
import { useEditorFeatures } from '../features/features-context';
import { extractHangingState, mergeHangingState } from '../text-style/text-style';
import {
  HangLineEndForcedIcon,
  HangLineEndNoneIcon,
  HangLineEndStandardIcon,
  HangLineStartOffIcon,
  HangLineStartOnIcon,
  WordWrapIcon,
  WordWrapOffIcon,
} from '../../icons';

type PartialParagraphStyle = Partial<ParagraphStyle>;

const LINE_END_OPTIONS: ReadonlyArray<{ value: 'none' | 'standard' | 'always'; label: string; icon: React.ReactElement }> = [
  { value: 'none', label: '없음', icon: <HangLineEndNoneIcon /> },
  { value: 'standard', label: '표준', icon: <HangLineEndStandardIcon /> },
  { value: 'always', label: '강제', icon: <HangLineEndForcedIcon /> },
];

function preventFocus(e: React.MouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

type KinsokuRibbonGroupProps = {
  paragraphStyle: PartialParagraphStyle | undefined;
  onParagraphStyleChange: (style: PartialParagraphStyle) => void;
  /** 글자 스타일이 선택되지 않았는지 — 변수 삽입 버튼 비활성화에 사용. */
  textStyleDisabled: boolean;
  /** 텍스트 편집 모드 활성 여부 — 변수 삽입 버튼 비활성화에 사용. */
  isTextEditing: boolean;
  /** 동적 텍스트 변수 토큰 삽입 콜백 (`masterPages` 피처 활성 시 노출). */
  onInsertTextVariable?: (kind: TextVariableKind) => void;
  /** 변수 삽입 드롭다운이 닫힐 때 텍스트 편집 포커스를 복원하는 리본 공용 콜백. */
  onSelectClose?: () => void;
};

/**
 * 텍스트 탭의 금칙처리 리본 그룹.
 *
 * 행두걸침(행 시작 문장부호 걸침) 토글, 행말걸침(행 끝 문장부호 걸침)
 * 선택, 워드랩(영문·숫자 단위 줄바꿈) 토글을 제공하며, `masterPages`
 * 피처가 활성화된 경우 동적 텍스트 변수 삽입 드롭다운을 함께 노출한다.
 *
 * @param props - 컴포넌트 props
 * @param props.paragraphStyle - 선택된 문단 스타일 (엔진 저장값)
 * @param props.onParagraphStyleChange - 문단 스타일 부분 변경 콜백
 * @param props.textStyleDisabled - 글자 스타일 미선택 여부
 * @param props.isTextEditing - 텍스트 편집 모드 활성 여부
 * @param props.onInsertTextVariable - 텍스트 변수 토큰 삽입 콜백
 * @param props.onSelectClose - 변수 삽입 드롭다운 닫힘 시 편집 포커스 복원 콜백
 * @returns 금칙처리 리본 그룹
 *
 * @example
 * ```tsx
 * <KinsokuRibbonGroup
 *   paragraphStyle={paragraphStyle}
 *   onParagraphStyleChange={onParagraphStyleChange}
 *   textStyleDisabled={textStyle === undefined}
 *   isTextEditing={isTextEditing}
 *   onInsertTextVariable={onInsertTextVariable}
 * />
 * ```
 */
export function KinsokuRibbonGroup(props: KinsokuRibbonGroupProps): React.ReactElement {
  const {
    paragraphStyle: paragraphStyleProp,
    onParagraphStyleChange,
    textStyleDisabled,
    isTextEditing,
    onInsertTextVariable,
    onSelectClose,
  } = props;

  const { masterPages: masterPagesEnabled } = useEditorFeatures();
  const paragraphStyleDisabled = paragraphStyleProp === undefined;

  const hangingState = extractHangingState(paragraphStyleProp?.hangingPunctuation);
  const lineEndValue: 'none' | 'standard' | 'always' | null =
    paragraphStyleDisabled ? 'none'
      : hangingState.lineEnd === 'always' ? 'always'
        : hangingState.lineEnd === true ? 'standard'
          : hangingState.lineEnd === false ? 'none'
            : null;

  /** 행말걸침 값(combo 선택)을 반영한다. lineStart는 보존한다. */
  const handleLineEndChange = React.useCallback(
    (value: 'none' | 'standard' | 'always'): void => {
      const current = extractHangingState(paragraphStyleProp?.hangingPunctuation);
      const newLineEnd = value === 'none' ? false : value === 'standard' ? true : 'always';
      const newLineStart = current.lineStart === undefined ? false : current.lineStart;
      onParagraphStyleChange({ hangingPunctuation: mergeHangingState(newLineEnd, newLineStart) ?? false });
    },
    [paragraphStyleProp, onParagraphStyleChange],
  );

  /** 행두걸침을 켬/끔 토글한다. lineEnd는 보존한다. */
  const handleLineStartToggle = React.useCallback((): void => {
    const current = extractHangingState(paragraphStyleProp?.hangingPunctuation);
    const newLineEnd = current.lineEnd === undefined ? false : current.lineEnd;
    const newLineStart = current.lineStart === true ? false : true;
    onParagraphStyleChange({ hangingPunctuation: mergeHangingState(newLineEnd, newLineStart) ?? false });
  }, [paragraphStyleProp, onParagraphStyleChange]);

  /** 워드랩을 켬/끔 토글한다. */
  const handleWordWrapToggle = React.useCallback((): void => {
    onParagraphStyleChange({ wordWrap: !(paragraphStyleProp?.wordWrap === true) });
  }, [paragraphStyleProp, onParagraphStyleChange]);

  return (
    <RibbonGroup label="금칙처리">
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <RibbonLargeButton
              {...props}
              icon={
                hangingState.lineStart === true
                  ? <HangLineStartOnIcon className="size-6" />
                  : <HangLineStartOffIcon className="size-6" />
              }
              label="행두걸침"
              active={hangingState.lineStart === true}
              onClick={handleLineStartToggle}
              disabled={paragraphStyleDisabled}
            />
          )}
        />
        <TooltipContent>행두걸침 (행 시작 문장부호 걸침)</TooltipContent>
      </Tooltip>
      <RibbonLargeComboBox
        value={lineEndValue}
        onValueChange={(v) => {
          if (v !== null) handleLineEndChange(v);
        }}
        options={LINE_END_OPTIONS}
        placeholder="행말걸침"
        labelPrefix="행말걸침"
        disabled={paragraphStyleDisabled}
        onMouseDown={preventFocus}
      />
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <RibbonLargeButton
              {...props}
              icon={
                paragraphStyleProp?.wordWrap === true
                  ? <WordWrapIcon className="size-6" />
                  : <WordWrapOffIcon className="size-6" />
              }
              label="워드랩"
              active={paragraphStyleProp?.wordWrap === true}
              onClick={handleWordWrapToggle}
              disabled={paragraphStyleDisabled}
            />
          )}
        />
        <TooltipContent>워드랩 (영문·숫자 단위 줄바꿈)</TooltipContent>
      </Tooltip>
      {masterPagesEnabled && onInsertTextVariable && (
        <DropdownMenu
          onOpenChange={(open: boolean): void => {
            if (!open) onSelectClose?.();
          }}
        >
          <DropdownMenuTrigger
            disabled={textStyleDisabled || !isTextEditing}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Hash className="size-5" />}
                label="변수 삽입"
                chevron
                disabled={textStyleDisabled || !isTextEditing}
              />
            )}
          />
          <DropdownMenuContent align="start">
            <DropdownMenuItem onClick={() => onInsertTextVariable('pageNumber')}>
              현재 페이지 번호 (#)
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onInsertTextVariable('pageCount')}>
              전체 페이지 수 (##)
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onInsertTextVariable('sectionName')}>
              챕터/섹션 이름 (§)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </RibbonGroup>
  );
}
