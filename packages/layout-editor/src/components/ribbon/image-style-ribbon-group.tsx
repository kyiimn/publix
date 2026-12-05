import * as React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  RibbonButton,
  RibbonToggleButton,
  RibbonLargeComboBox,
  RibbonGroup,
  RibbonGrid,
  RibbonRow,
  RibbonStack,
  RibbonSeparator,
  RibbonUnitInput,
} from '@publix/ui';
import { normalizeRotationDeg, type ImageObjectFit, type TextWrapMode } from 'layout-element/react';
import type { ImageStyle, PartialImageStyle, TextWrapOffset } from '../dialog';
import { AngleIcon, WrapContourIcon, WrapBoundingBoxIcon, WrapNoneIcon } from '../../icons';
import {
  ArrowDownFromLine,
  ArrowLeftFromLine,
  ArrowRightFromLine,
  ArrowUpFromLine,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  RotateCw,
  Scan,
  SlidersHorizontal,
  StretchHorizontal,
} from 'lucide-react';

/**
 * 이미지 스타일 편집에 사용할 수 있는 objectFit 옵션.
 * @readonly
 */
const OBJECT_FIT_OPTIONS: ReadonlyArray<{ value: ImageObjectFit; label: string; icon: React.ReactElement }> = [
  { value: 'cover', label: '채우기', icon: <Crop /> },
  { value: 'contain', label: '맞추기', icon: <Scan /> },
  { value: 'fill', label: '늘리기', icon: <StretchHorizontal /> },
  { value: 'none', label: '사용자정의', icon: <SlidersHorizontal /> },
];

/**
 * 오버랩 모드 아이콘 + 라벨 매핑.
 * - `path`: 이미지 불투명 픽셀 윤곽 (WrapContourIcon)
 * - `frame`: 프레임 전체 사각형 (WrapBoundingBoxIcon)
 * - `none`: 오버랩 없음 (WrapNoneIcon)
 * @readonly
 */
const OVERLAP_MODE_ICONS: ReadonlyArray<{ value: TextWrapMode; label: string; icon: React.ReactElement }> = [
  { value: 'contour', label: '윤곽', icon: <WrapContourIcon /> },
  { value: 'bounding-box', label: '테두리 상자', icon: <WrapBoundingBoxIcon /> },
  { value: 'none', label: '없음', icon: <WrapNoneIcon /> },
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
  value: number | boolean | string | TextWrapOffset | TextWrapMode | null,
): PartialImageStyle {
  const partial: PartialImageStyle = {};
  (partial as Record<string, number | boolean | string | TextWrapOffset | TextWrapMode | undefined>)[field] =
    value === null ? undefined : value;
  return partial;
}

/** 이미지 스타일 숫자 입력 필드의 로컬 타이핑 상태. */
type ImageTypingState = {
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
  rotation: number | null;
  textWrapOffsetTop: number | null;
  textWrapOffsetRight: number | null;
  textWrapOffsetBottom: number | null;
  textWrapOffsetLeft: number | null;
};

/**
 * ImageStyle prop에서 로컬 타이핑 상태를 추출한다.
 *
 * textWrapOffset은 4방향(top/right/bottom/left)을 각각 추출한다.
 *
 * @param prop - 부모로부터 받은 PartialImageStyle
 * @returns 타이핑 상태 초기값
 */
const extractImageTypingState = (prop: PartialImageStyle | undefined): ImageTypingState => {
  const padding = prop?.textWrapOffset;
  return {
    x: prop?.x ?? null,
    y: prop?.y ?? null,
    width: prop?.width ?? null,
    height: prop?.height ?? null,
    rotation: prop?.rotation ?? null,
    textWrapOffsetTop: padding?.top ?? null,
    textWrapOffsetRight: padding?.right ?? null,
    textWrapOffsetBottom: padding?.bottom ?? null,
    textWrapOffsetLeft: padding?.left ?? null,
  };
};

const isTypingField = (field: keyof ImageTypingState): boolean =>
  field === 'x'
  || field === 'y'
  || field === 'width'
  || field === 'height'
  || field === 'rotation';

/** 오버랩 패딩 방향 → typingState 필드 매핑. */
const OVERLAP_PADDING_FIELD_MAP: Readonly<Record<'top' | 'right' | 'bottom' | 'left', keyof ImageTypingState>> = {
  top: 'textWrapOffsetTop',
  right: 'textWrapOffsetRight',
  bottom: 'textWrapOffsetBottom',
  left: 'textWrapOffsetLeft',
};

/** 오버랩 패딩 4방향 표시 순서 (2×2 그리드: 위/오른쪽/아래/왼쪽). */
const OVERLAP_PADDING_DIRECTIONS: ReadonlyArray<{ direction: 'top' | 'right' | 'bottom' | 'left'; label: string; icon: React.ReactElement }> = [
  { direction: 'top', label: '위', icon: <ArrowUpFromLine className="size-4" /> },
  { direction: 'right', label: '오른쪽', icon: <ArrowRightFromLine className="size-4" /> },
  { direction: 'bottom', label: '아래', icon: <ArrowDownFromLine className="size-4" /> },
  { direction: 'left', label: '왼쪽', icon: <ArrowLeftFromLine className="size-4" /> },
];

/** Popover 트리거/Select 트리거/Button 클릭 시 포커스를 이동시키지 않는다.
 * 포커스가 이동하면 EditManager가 textEditMode를 비활성화시키기 때문이다.
 * @param e - 마우스/포커스 이벤트
 * @returns {void}
 */
function preventFocus(e: React.MouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

type ImageStyleRibbonGroupProps = {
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
 * 이미지 스타일 인라인 리본 그룹.
 *
 * 맞춤(objectFit), X, Y, 너비, 높이, 오버랩 패딩(4방향 각각),
 * 오버랩 모드를 편집한다.
 *
 * textWrapOffset은 top/right/bottom/left 4방향을 2×2 그리드로 각각 편집하며,
 * 한 방향을 변경해도 나머지 방향은 유지된다.
 *
 * @param props - {@link ImageStyleRibbonGroupProps}
 * @returns 이미지 스타일 리본 그룹 JSX
 *
 * @example
 * ```tsx
 * <ImageStyleRibbonGroup
 *   imageStyle={selectionImageStyle}
 *   onImageStyleChange={handlePopoverImageStyleChange}
 *   imageFrameCount={imageFrameCount}
 *   selectionKey={selectionKey}
 * />
 * ```
 */
const ImageStyleRibbonGroupImpl = ({
  imageStyle: imageStyleProp,
  onImageStyleChange,
  imageFrameCount,
  selectionKey,
}: ImageStyleRibbonGroupProps): React.ReactElement => {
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
    (field: keyof ImageStyle, value: number | boolean | string | TextWrapOffset | TextWrapMode | null): void => {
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

  const handleRotateBy = React.useCallback(
    (delta: number): void => {
      const next = normalizeRotationDeg((imageStyleProp?.rotation ?? 0) + delta);
      handleChange('rotation', next);
    },
    [imageStyleProp?.rotation, handleChange],
  );

  /**
   * textWrapOffset의 특정 방향 값을 변경한다.
   * 변경된 방향만 갱신하고 나머지 3방향은 기존 값을 유지한다.
   *
   * @param direction - 변경할 방향 (top/right/bottom/left)
   * @param value - 새 패딩 값 (null이면 0으로 설정)
   * @returns {void}
   */
  const handleTextWrapOffsetChange = React.useCallback(
    (direction: 'top' | 'right' | 'bottom' | 'left', value: number | null): void => {
      setTypingState((prev) => ({
        ...prev,
        [OVERLAP_PADDING_FIELD_MAP[direction]]: value,
      }));
      const current = imageStyleProp?.textWrapOffset;
      const next: TextWrapOffset = {
        top: current?.top ?? 0,
        right: current?.right ?? 0,
        bottom: current?.bottom ?? 0,
        left: current?.left ?? 0,
      };
      next[direction] = value ?? 0;
      onImageStyleChange({ textWrapOffset: next });
    },
    [imageStyleProp, onImageStyleChange],
  );

  return (
    <>
      <RibbonGroup label="배치">
        <RibbonLargeComboBox
          disabled={disabled}
          value={disabled ? 'cover' : imageStyleProp?.objectFit ?? null}
          onValueChange={(v): void => handleChange('objectFit', v)}
          nullable={showNullOption}
          nullLabel="선택안함"
          placeholder="배치"
          options={OBJECT_FIT_OPTIONS.map((o) => ({ value: o.value, label: o.label, icon: o.icon }))}
          onMouseDown={preventFocus}
        />
        <RibbonSeparator />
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
                      className="w-20"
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
                      className="w-20"
                    />
                  </div>
                )}
              />
              <TooltipContent>이미지 Y 위치</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
        <RibbonSeparator />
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
                      className="w-20"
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
                      className="w-20"
                    />
                  </div>
                )}
              />
              <TooltipContent>이미지 높이</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="변형">
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonToggleButton
                    {...props}
                    disabled={disabled}
                    active={imageStyleProp?.flipX === true}
                    onClick={(): void => handleChange('flipX', !(imageStyleProp?.flipX === true))}
                    onMouseDown={preventFocus}
                    aria-label="이미지 좌우 반전"
                  >
                    <FlipHorizontal2 className="size-4" />
                  </RibbonToggleButton>
                )}
              />
              <TooltipContent>이미지 좌우 반전</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonToggleButton
                    {...props}
                    disabled={disabled}
                    active={imageStyleProp?.flipY === true}
                    onClick={(): void => handleChange('flipY', !(imageStyleProp?.flipY === true))}
                    onMouseDown={preventFocus}
                    aria-label="이미지 상하 반전"
                  >
                    <FlipVertical2 className="size-4" />
                  </RibbonToggleButton>
                )}
              />
              <TooltipContent>이미지 상하 반전</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonButton
                    {...props}
                    disabled={disabled}
                    onClick={(): void => handleRotateBy(-90)}
                    onMouseDown={preventFocus}
                    aria-label="이미지 반시계 90도 회전"
                  >
                    <RotateCcw className="size-4" />
                  </RibbonButton>
                )}
              />
              <TooltipContent>반시계 90° 회전</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonButton
                    {...props}
                    disabled={disabled}
                    onClick={(): void => handleRotateBy(90)}
                    onMouseDown={preventFocus}
                    aria-label="이미지 시계 90도 회전"
                  >
                    <RotateCw className="size-4" />
                  </RibbonButton>
                )}
              />
              <TooltipContent>시계 90° 회전</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
        <RibbonSeparator />
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <AngleIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={disabled}
                      value={typingState.rotation}
                      onValueChange={(v): void => {
                        if (v !== null) handleChange('rotation', normalizeRotationDeg(v));
                      }}
                      unit="°"
                      min={-360}
                      max={360}
                      step={1}
                      maxDecimalDigits={1}
                      className="w-16"
                      aria-label="이미지 개별 회전 각도"
                    />
                  </div>
                )}
              />
              <TooltipContent>이미지 개별 회전 각도</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <RibbonButton
              disabled={disabled || imageStyleProp?.rotation === 0}
              onClick={(): void => handleChange('rotation', 0)}
              onMouseDown={preventFocus}
              aria-label="이미지 회전 초기화"
              className="h-[22px] w-full justify-center px-1.5 text-xs"
            >
              <span>회전 0°</span>
            </RibbonButton>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="오버랩">
        <RibbonLargeComboBox
          disabled={disabled}
          value={disabled ? 'contour' : imageStyleProp?.textWrapMode ?? null}
          onValueChange={(v): void => handleChange('textWrapMode', v)}
          nullable={showNullOption}
          nullLabel="선택안함"
          placeholder="오버랩"
          options={OVERLAP_MODE_ICONS.map((o) => ({ value: o.value, label: o.label, icon: o.icon }))}
          onMouseDown={preventFocus}
        />
        <RibbonSeparator />
        <RibbonGrid cols={2}>
          {OVERLAP_PADDING_DIRECTIONS.map(({ direction, label, icon }) => (
            <Tooltip key={direction}>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex h-[22px] items-center gap-0.5">
                    <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">{icon}</span>
                    <RibbonUnitInput
                      disabled={disabled}
                      value={typingState[OVERLAP_PADDING_FIELD_MAP[direction]]}
                      onValueChange={(v): void => handleTextWrapOffsetChange(direction, v !== null ? Math.max(0, v) : null)}
                      unit="mm"
                      step={0.1}
                      min={0}
                      maxDecimalDigits={2}
                      className="w-16"
                    />
                  </div>
                )}
              />
              <TooltipContent>오버랩 패딩 {label}</TooltipContent>
            </Tooltip>
          ))}
        </RibbonGrid>
      </RibbonGroup>
    </>
  );
};

export const ImageStyleRibbonGroup = React.memo(ImageStyleRibbonGroupImpl);