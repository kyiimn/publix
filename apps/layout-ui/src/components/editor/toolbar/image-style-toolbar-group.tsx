import * as React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  RibbonComboBox,
  RibbonGroup,
  RibbonRow,
  RibbonStack,
  RibbonToggleButton,
  RibbonUnitInput,
} from '@publix/ui';
import type { ImageObjectFit, TextWrapMode } from 'layout-element/react';
import type { PartialImageStyle, TextWrapOffset } from '@/components/editor/popover';
import { WrapContourIcon, WrapBoundingBoxIcon, WrapNoneIcon } from '@/icons';
import { ChevronsDownUpIcon } from 'lucide-react';

/**
 * 이미지 스타일 편집에 사용할 수 있는 objectFit 옵션.
 * @readonly
 */
const OBJECT_FIT_OPTIONS: ReadonlyArray<{ value: ImageObjectFit; label: string }> = [
  { value: 'cover', label: '채우기' },
  { value: 'contain', label: '맞추기' },
  { value: 'fill', label: '늘리기' },
  { value: 'none', label: '사용자정의' },
];

/**
 * 오버랩 모드 아이콘 + 라벨 매핑.
 * - `path`: 이미지 불투명 픽셀 윤곽 (WrapContourIcon)
 * - `frame`: 프레임 전체 사각형 (WrapBoundingBoxIcon)
 * - `none`: 오버랩 없음 (WrapNoneIcon)
 * @readonly
 */
const OVERLAP_MODE_ICONS: ReadonlyArray<{ value: TextWrapMode; label: string; Icon: React.FC<React.SVGProps<SVGSVGElement>> }> = [
  { value: 'contour', label: '윤곽', Icon: WrapContourIcon },
  { value: 'bounding-box', label: '테두리 상자', Icon: WrapBoundingBoxIcon },
  { value: 'none', label: '없음', Icon: WrapNoneIcon },
];

/**
 * 단일 이미지 스타일 필드 변경만 담은 객체를 생성한다.
 *
 * @param field - 변경할 필드명
 * @param value - 새 값. `null`이면 필드를 undefined로 설정(선택안함)
 * @returns 변경된 필드만 담은 partial 객체
 *
 * @example
 * buildPartialImageStyle('objectFit', 'none') // { objectFit: 'none' }
 * buildPartialImageStyle('textWrapMode', 'frame') // { textWrapMode: 'frame' }
 * buildPartialImageStyle('x', null)             // { x: undefined }
 */
function buildPartialImageStyle(
  field: keyof ImageStyle,
  value: number | string | TextWrapOffset | TextWrapMode | null,
): PartialImageStyle {
  const partial: PartialImageStyle = {};
  (partial as Record<string, number | string | TextWrapOffset | TextWrapMode | undefined>)[field] =
    value === null ? undefined : value;
  return partial;
}

type ImageStyle = {
  objectFit: ImageObjectFit;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  textWrapMode: TextWrapMode;
  textWrapOffset: TextWrapOffset;
};

/** 이미지 스타일 숫자 입력 필드의 로컬 타이핑 상태. */
type ImageTypingState = {
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
  textWrapOffset: number | null;
};

/**
 * ImageStyle prop에서 로컬 타이핑 상태를 추출한다.
 *
 * textWrapOffset은 4방향이 모두 같으면 그 값을, 아니면 undefined를 반환한다.
 *
 * @param prop - 부모로부터 받은 PartialImageStyle
 * @returns 타이핑 상태 초기값
 */
const extractImageTypingState = (prop: PartialImageStyle | undefined): ImageTypingState => {
  const padding = prop?.textWrapOffset;
  let textWrapOffsetValue: number | null = null;
  if (padding) {
    const { top, right, bottom, left } = padding;
    if (top === right && right === bottom && bottom === left) {
      textWrapOffsetValue = top;
    }
    // 4방향이 다르면 undefined(null) — 단일 입력으로 표시 불가
  }
  return {
    x: prop?.x ?? null,
    y: prop?.y ?? null,
    width: prop?.width ?? null,
    height: prop?.height ?? null,
    textWrapOffset: textWrapOffsetValue,
  };
};

const isTypingField = (field: keyof ImageTypingState): boolean =>
  field === 'x'
  || field === 'y'
  || field === 'width'
  || field === 'height'
  || field === 'textWrapOffset';

/** Popover 트리거/Select 트리거/Button 클릭 시 포커스를 이동시키지 않는다.
 * 포커스가 이동하면 EditManager가 textEditMode를 비활성화시키기 때문이다.
 * @param e - 마우스/포커스 이벤트
 * @returns {void}
 */
function preventFocus(e: React.MouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

type ImageStyleToolbarGroupProps = {
  /** 선택된 이미지 프레임(들)에서 추출한 이미지 스타일. `undefined`면 비활성화. */
  imageStyle: PartialImageStyle | undefined;
  /** 실시간 변경 콜백. 모든 컨트롤 편집마다 즉시 발생한다. */
  onImageStyleChange: (style: PartialImageStyle) => void;
  /** 선택된 이미지 프레임 수. 1이면 "선택안함" 옵션 숨김. */
  imageFrameCount: number;
  /** 선택 대상의 고유 키. 선택 대상이 바뀌면 로컬 상태를 prop과 동기화. */
  selectionKey: string;
};

/**
 * 이미지 스타일 인라인 툴바 그룹.
 *
 * 맞춤(objectFit), X, Y, 너비, 높이, 오버랩 패딩(균등 시 단일 값),
 * 오버랩 모드를 편집한다.
 *
 * textWrapOffset은 4방향이 모두 같으면 단일 값으로 표시하고,
 * 여기에 값을 설정하면 4방향 모두에 동일한 값이 적용된다.
 * 4방향이 다르면 undefined로 표시된다.
 *
 * @param props - {@link ImageStyleToolbarGroupProps}
 * @returns 이미지 스타일 툴바 그룹 JSX
 *
 * @example
 * ```tsx
 * <ImageStyleToolbarGroup
 *   imageStyle={selectionImageStyle}
 *   onImageStyleChange={handlePopoverImageStyleChange}
 *   imageFrameCount={imageFrameCount}
 *   selectionKey={selectionKey}
 * />
 * ```
 */
const ImageStyleToolbarGroupImpl = ({
  imageStyle: imageStyleProp,
  onImageStyleChange,
  imageFrameCount,
  selectionKey,
}: ImageStyleToolbarGroupProps): React.ReactElement => {
  const disabled = imageStyleProp === undefined;
  const showNullOption = imageFrameCount !== 1;
  /** objectFit이 'none'일 때만 x/y/width/height 편집 가능. cover/contain/fill은 엔진이 자동 계산하므로 비활성화. */
  const positionEditable = imageStyleProp?.objectFit === 'none';

  const [typingState, setTypingState] = React.useState<ImageTypingState>(() =>
    extractImageTypingState(imageStyleProp),
  );
  const prevKeyRef = React.useRef(selectionKey);
  const prevImageStyleRef = React.useRef(imageStyleProp);

  React.useEffect(() => {
    const keyChanged = prevKeyRef.current !== selectionKey;
    const imageStyleChanged = prevImageStyleRef.current !== imageStyleProp;
    if (!keyChanged && !imageStyleChanged) return;
    prevKeyRef.current = selectionKey;
    prevImageStyleRef.current = imageStyleProp;
    setTypingState(extractImageTypingState(imageStyleProp));
  }, [selectionKey, imageStyleProp]);

  /**
   * 사용자가 특정 필드를 변경했을 때 부모로 emit한다.
   * 다른 필드는 현재 prop 그대로 유지되며, 변경된 필드만 전달한다.
   *
   * @param field - 변경된 필드명
   * @param value - 새 값
   * @returns {void}
   */
  const handleChange = React.useCallback(
    (field: keyof ImageStyle, value: number | string | TextWrapOffset | TextWrapMode | null): void => {
      if (isTypingField(field as keyof ImageTypingState)) {
        setTypingState((prev) => ({
          ...prev,
          [field]: value,
        }));
      }
      onImageStyleChange(buildPartialImageStyle(field, value));
    },
    [onImageStyleChange],
  );

  /**
   * textWrapOffset 값을 변경한다.
   * 4방향 모두에 동일한 값을 설정한다.
   *
   * @param value - 새 패딩 값 (null이면 undefined로 전달)
   * @returns {void}
   */
  const handleTextWrapOffsetChange = React.useCallback(
    (value: number | null): void => {
      setTypingState((prev) => ({
        ...prev,
        textWrapOffset: value,
      }));
      if (value === null) {
        onImageStyleChange({ textWrapOffset: undefined });
      } else {
        const padding: TextWrapOffset = { top: value, right: value, bottom: value, left: value };
        onImageStyleChange({ textWrapOffset: padding });
      }
    },
    [onImageStyleChange],
  );

  return (
    <>
      <RibbonGroup label="배치">
        <RibbonRow>
          <RibbonComboBox
            disabled={disabled}
            value={imageStyleProp?.objectFit ?? null}
            onValueChange={(v): void => handleChange('objectFit', v)}
            nullable={showNullOption}
            nullLabel="선택안함"
            options={OBJECT_FIT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            widthClass="w-24"
            onMouseDown={preventFocus}
          />
        </RibbonRow>
      </RibbonGroup>
      <RibbonGroup label="위치">
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <span className="mr-0.5 w-4 shrink-0 text-right text-xs text-muted-foreground">X</span>
                    <RibbonUnitInput
                      disabled={disabled || !positionEditable}
                      value={typingState.x}
                      onValueChange={(v): void => handleChange('x', v)}
                      unit="mm"
                      step={0.1}
                      maxDecimalDigits={2}
                      className="w-26"
                    />
                  </div>
                )}
              />
              <TooltipContent>이미지 X 위치</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <span className="mr-0.5 w-4 shrink-0 text-right text-xs text-muted-foreground">Y</span>
                    <RibbonUnitInput
                      disabled={disabled || !positionEditable}
                      value={typingState.y}
                      onValueChange={(v): void => handleChange('y', v)}
                      unit="mm"
                      step={0.1}
                      maxDecimalDigits={2}
                      className="w-26"
                    />
                  </div>
                )}
              />
              <TooltipContent>이미지 Y 위치</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="크기">
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <span className="mr-0.5 w-4 shrink-0 text-right text-xs text-muted-foreground">W</span>
                    <RibbonUnitInput
                      disabled={disabled || !positionEditable}
                      value={typingState.width}
                      onValueChange={(v): void => handleChange('width', v)}
                      unit="mm"
                      step={0.1}
                      maxDecimalDigits={2}
                      className="w-26"
                    />
                  </div>
                )}
              />
              <TooltipContent>이미지 너비</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <span className="mr-0.5 w-4 shrink-0 text-right text-xs text-muted-foreground">H</span>
                    <RibbonUnitInput
                      disabled={disabled || !positionEditable}
                      value={typingState.height}
                      onValueChange={(v): void => handleChange('height', v)}
                      unit="mm"
                      step={0.1}
                      maxDecimalDigits={2}
                      className="w-26"
                    />
                  </div>
                )}
              />
              <TooltipContent>이미지 높이</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="오버랩">
        <RibbonStack>
          <RibbonRow>
            {OVERLAP_MODE_ICONS.map((opt) => (
              <Tooltip key={opt.value}>
                <TooltipTrigger
                  render={(props) => (
                    <RibbonToggleButton
                      {...props}
                      active={imageStyleProp?.textWrapMode === undefined ? undefined : imageStyleProp.textWrapMode === opt.value}
                      onClick={() => handleChange('textWrapMode', imageStyleProp?.textWrapMode === opt.value ? null : opt.value)}
                      disabled={disabled}
                      onMouseDown={preventFocus}
                      aria-label={opt.label}
                    >
                      <opt.Icon className="size-5" />
                    </RibbonToggleButton>
                  )}
                />
                <TooltipContent>{opt.label}</TooltipContent>
              </Tooltip>
            ))}
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <ChevronsDownUpIcon className="size-3.5" />
                    <RibbonUnitInput
                      disabled={disabled}
                      value={typingState.textWrapOffset}
                      onValueChange={(v): void => handleTextWrapOffsetChange(v !== null ? Math.max(0, v) : null)}
                      unit="mm"
                      step={0.1}
                      min={0}
                      maxDecimalDigits={2}
                      className="w-24"
                    />
                  </div>
                )}
              />
              <TooltipContent>오버랩 패딩 (4방향 동일)</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
    </>
  );
};

export const ImageStyleToolbarGroup = React.memo(ImageStyleToolbarGroupImpl);