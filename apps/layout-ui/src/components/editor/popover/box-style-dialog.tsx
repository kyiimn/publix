import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { UnitInput } from '@/components/ui/unit-input';
import { Slider } from '@/components/ui/slider';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { fetchApi } from '@/lib/api';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import type { ColorInfoListResponse } from '@paper-gen/dto';
import type { BoxRole, BoxBorderStyle, BoxPosition } from 'layout-element/react';
import { BOX_POSITION_OPTIONS } from '@/components/editor/box-position';
import { Z_INDEX_MAX_LAYOUT } from 'layout-element';
import { type LayoutEditorRole, getRoleOptions } from '@/components/editor/box-role';
import {
  Layers,
  AlignVerticalJustifyCenter,
  Palette,
  LineStyle,
  SquareDashedTopSolid,
  Tag,
  ShieldAlert,
  Droplet,
} from 'lucide-react';

const NULL_VALUE = '__null__';

/**
 * 박스 테두리/배경/여백 관련 스타일 집합.
 * `position`/`zIndex`/`role`/`priority`는 박스 메타데이터 성격이라 함께 포함한다.
 */
export type BoxStyle = {
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  borderTopWidth: number;
  borderRightWidth: number;
  borderBottomWidth: number;
  borderLeftWidth: number;
  borderStyle: BoxBorderStyle;
  borderColor: string;
  backgroundColor: string;
  backgroundOpacity: number;
  position: BoxPosition;
  zIndex: number;
  role: BoxRole;
  priority: number;
};

/** 다중 선택 시 충돌 필드는 `undefined`로 표기되는 부분 박스 스타일. */
export type PartialBoxStyle = {
  [K in keyof BoxStyle]?: BoxStyle[K];
};

type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const BOX_BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: BoxBorderStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
];

/**
 * `UnitInput`의 `onChange`를 number|null 핸들러로 변환한다.
 * @param handler - 값 변환 후 호출될 콜백
 * @returns React.ChangeEventHandler<HTMLInputElement>
 * @example
 * nullableUnitChange((v) => onBoxStyleChange(buildPartialBoxStyle('paddingTop', v)))
 */
function nullableUnitChange(handler: (value: number | null) => void): React.ChangeEventHandler<HTMLInputElement> {
  return (e) => {
    const raw = e.target.value;
    if (raw === '' || raw === undefined || raw === null) {
      handler(null);
    } else {
      handler(Number(raw));
    }
  };
}

/**
 * 단일 필드 변경만 담은 `PartialBoxStyle`을 생성한다.
 * 값이 `null`이면 해당 필드를 `undefined`로 표기하여 부모가 "값 제거/무시"로 해석하게 한다.
 *
 * @param field - 변경할 박스 스타일 필드명
 * @param value - 새 값. `null`이면 필드가 제거됨을 의미
 * @returns 단일 필드만 포함하는 부분 스타일 객체
 * @example
 * buildPartialBoxStyle('borderStyle', 'dashed') // { borderStyle: 'dashed' }
 * buildPartialBoxStyle('borderColor', null)     // { borderColor: undefined }
 */
function buildPartialBoxStyle(field: keyof BoxStyle, value: number | string | null): PartialBoxStyle {
  const partial: PartialBoxStyle = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

type BoxTypingState = {
  paddingTop: number | null;
  paddingRight: number | null;
  paddingBottom: number | null;
  paddingLeft: number | null;
  borderTopWidth: number | null;
  borderRightWidth: number | null;
  borderBottomWidth: number | null;
  borderLeftWidth: number | null;
  zIndex: number | null;
  priority: number | null;
};

const isBoxTypingField = (field: keyof BoxStyle): field is keyof BoxTypingState =>
  field === 'paddingTop'
  || field === 'paddingRight'
  || field === 'paddingBottom'
  || field === 'paddingLeft'
  || field === 'borderTopWidth'
  || field === 'borderRightWidth'
  || field === 'borderBottomWidth'
  || field === 'borderLeftWidth'
  || field === 'zIndex'
  || field === 'priority';

const setBoxTypingField = (
  prev: BoxTypingState,
  field: keyof BoxTypingState,
  value: number | string | null,
): BoxTypingState => ({
  ...prev,
  [field]: value,
});

const extractBoxTypingState = (prop: PartialBoxStyle | undefined): BoxTypingState => ({
  paddingTop: prop?.paddingTop ?? null,
  paddingRight: prop?.paddingRight ?? null,
  paddingBottom: prop?.paddingBottom ?? null,
  paddingLeft: prop?.paddingLeft ?? null,
  borderTopWidth: prop?.borderTopWidth ?? null,
  borderRightWidth: prop?.borderRightWidth ?? null,
  borderBottomWidth: prop?.borderBottomWidth ?? null,
  borderLeftWidth: prop?.borderLeftWidth ?? null,
  zIndex: prop?.zIndex ?? null,
  priority: prop?.priority ?? null,
});

export type BoxStyleDialogProps = {
  /** 선택된 박스들의 병합된 박스 스타일. undefined면 비활성화. */
  boxStyle: PartialBoxStyle | undefined;
  /** 확인 시 박스 스타일 변경을 일괄 적용할 콜백. */
  onBoxStyleChange: (style: PartialBoxStyle) => void;
  /** 선택된 박스의 content 타입. null이면 빈 박스. */
  contentType: 'image' | 'paragraph' | 'table' | null | undefined;
  /** LayoutEditor의 역할. */
  editorRole: LayoutEditorRole | undefined;
  /** 현재 선택된 박스 개수. 1개일 때 "선택안함" 옵션을 숨긴다. */
  boxCount: number;
  /** Dialog 열림 상태. */
  open: boolean;
  /** Dialog 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /**
   * 선택 대상의 고유 키. 선택 대상이 바뀌거나 다이얼로그가 열릴 때
   * 로컬 상태를 prop과 동기화하는 데 사용된다.
   */
  selectionKey: string;
};

/**
 * 박스 여백/테두리/색상/position/zIndex/role/priority 편집 Dialog.
 *
 * 기존 BoxStylePopover와 달리 즉시 반영하지 않고 확인 버튼을 통해 일괄 반영한다.
 * 다중 선택 시에도 작동하며, 일치하지 않는 필드는 undefined로 표시된다.
 * 확인 시 undefined인 필드는 제외하고 적용한다.
 *
 * @param props - {@link BoxStyleDialogProps}
 * @returns Dialog React 요소
 */
export function BoxStyleDialog({
  boxStyle: boxStyleProp,
  onBoxStyleChange,
  contentType,
  editorRole,
  boxCount,
  open,
  onOpenChange,
  selectionKey,
}: BoxStyleDialogProps): React.ReactElement {
  const disabled = boxStyleProp === undefined;
  const showNullOption = boxCount !== 1;

  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);
  const [typingState, setTypingState] = React.useState<BoxTypingState>(() =>
    extractBoxTypingState(boxStyleProp),
  );
  // Select/Slider 컨트롤 상태 (localBoxStyle)
  const [localBoxStyle, setLocalBoxStyle] = React.useState<PartialBoxStyle>(() => ({ ...boxStyleProp ?? {} }));

  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevBoxStyleRef = React.useRef(boxStyleProp);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    const boxStyleChanged = prevBoxStyleRef.current !== boxStyleProp;
    if (!openChanged && !keyChanged && !boxStyleChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    prevBoxStyleRef.current = boxStyleProp;
    setTypingState(extractBoxTypingState(boxStyleProp));
    setLocalBoxStyle({ ...boxStyleProp ?? {} });
  }, [open, selectionKey, boxStyleProp]);

  // Dialog가 열릴 때 컬러 옵션을 한 번 가져온다.
  React.useEffect(() => {
    if (!open) return;

    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          setColorOptions(data.items.map((c) => ({ name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black })));
        }
      })
      .catch(() => { });
  }, [open]);

  // ── 확인: 로컬 편집 상태를 부모에 일괄 반영 ──
  const handleConfirm = React.useCallback((): void => {
    const patch: PartialBoxStyle = {};

    // UnitInput 필드: null이면 건너뛰고, 값이 있으면 적용
    if (typingState.paddingTop !== null) patch.paddingTop = Math.max(0, typingState.paddingTop);
    if (typingState.paddingRight !== null) patch.paddingRight = Math.max(0, typingState.paddingRight);
    if (typingState.paddingBottom !== null) patch.paddingBottom = Math.max(0, typingState.paddingBottom);
    if (typingState.paddingLeft !== null) patch.paddingLeft = Math.max(0, typingState.paddingLeft);
    if (typingState.borderTopWidth !== null) patch.borderTopWidth = Math.max(0, typingState.borderTopWidth);
    if (typingState.borderRightWidth !== null) patch.borderRightWidth = Math.max(0, typingState.borderRightWidth);
    if (typingState.borderBottomWidth !== null) patch.borderBottomWidth = Math.max(0, typingState.borderBottomWidth);
    if (typingState.borderLeftWidth !== null) patch.borderLeftWidth = Math.max(0, typingState.borderLeftWidth);
    if (typingState.zIndex !== null) patch.zIndex = Math.max(0, Math.min(typingState.zIndex, Z_INDEX_MAX_LAYOUT));
    if (typingState.priority !== null) patch.priority = typingState.priority;

    // Select/Slider 필드: undefined가 아니면 적용 (undefined는 "일치하지 않음"이므로 건너뛰기)
    if (localBoxStyle.borderStyle !== undefined) patch.borderStyle = localBoxStyle.borderStyle;
    if (localBoxStyle.borderColor !== undefined) patch.borderColor = localBoxStyle.borderColor || undefined;
    if (localBoxStyle.backgroundColor !== undefined) patch.backgroundColor = localBoxStyle.backgroundColor || undefined;
    if (localBoxStyle.backgroundOpacity !== undefined) patch.backgroundOpacity = localBoxStyle.backgroundOpacity;
    if (localBoxStyle.position !== undefined) patch.position = localBoxStyle.position;
    if (localBoxStyle.role !== undefined) patch.role = localBoxStyle.role;

    if (Object.keys(patch).length > 0) {
      onBoxStyleChange(patch);
    }

    onOpenChange(false);
  }, [typingState, localBoxStyle, onBoxStyleChange, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="max-w-72 max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            박스 속성
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {/* 여백 (padding) — 상/하/좌/우 */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col items-center gap-1.5">
              <UnitInput
                disabled={disabled}
                value={typingState.paddingTop}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'paddingTop', v !== null ? Math.max(0, v) : null)))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
              <div className="flex items-center justify-center gap-1.5 relative w-full h-16">
                <UnitInput
                  disabled={disabled}
                  value={typingState.paddingLeft}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'paddingLeft', v !== null ? Math.max(0, v) : null)))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute top-1 left-1 bg-popover"
                />
                <div className="size-16 rounded-md border border-input bg-muted/40 flex items-center justify-center text-sm text-muted-foreground">
                  여백
                </div>
                <UnitInput
                  disabled={disabled}
                  value={typingState.paddingRight}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'paddingRight', v !== null ? Math.max(0, v) : null)))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute bottom-1 right-1 bg-popover"
                />
              </div>
              <UnitInput
                disabled={disabled}
                value={typingState.paddingBottom}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'paddingBottom', v !== null ? Math.max(0, v) : null)))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
            </div>
          </div>

          <div className="border-t" />

          {/* 테두리 두께 — 상/하/좌/우 */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col items-center gap-1.5">
              <UnitInput
                disabled={disabled}
                value={typingState.borderTopWidth}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'borderTopWidth', v !== null ? Math.max(0, v) : null)))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
              <div className="flex items-center justify-center gap-1.5 relative w-full h-16">
                <UnitInput
                  disabled={disabled}
                  value={typingState.borderLeftWidth}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'borderLeftWidth', v !== null ? Math.max(0, v) : null)))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute top-1 left-1 bg-popover"
                />
                <div className="size-16 rounded-md border-2 border-dashed border-input bg-muted/40 flex items-center justify-center text-sm text-muted-foreground">
                  테두리
                </div>
                <UnitInput
                  disabled={disabled}
                  value={typingState.borderRightWidth}
                  onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'borderRightWidth', v !== null ? Math.max(0, v) : null)))}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                  className="w-28 absolute bottom-1 right-1 bg-popover"
                />
              </div>
              <UnitInput
                disabled={disabled}
                value={typingState.borderBottomWidth}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'borderBottomWidth', v !== null ? Math.max(0, v) : null)))}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2
                className="w-28"
              />
            </div>
          </div>

          {/* 테두리 스타일 */}
          <div className="flex items-center gap-2">
            <LineStyle className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">스타일</span>
            <Select
              disabled={disabled}
              value={localBoxStyle.borderStyle ?? 'solid'}
              onValueChange={(value) => {
                setLocalBoxStyle((prev) => ({ ...prev, borderStyle: value as BoxBorderStyle }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localBoxStyle.borderStyle != null
                    ? (BOX_BORDER_STYLE_OPTIONS.find((o) => o.value === localBoxStyle.borderStyle)?.label ?? '실선')
                    : '실선'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {BOX_BORDER_STYLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 테두리 색상 */}
          <div className="flex items-center gap-2">
            <Palette className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">색상</span>
            <Select
              disabled={disabled}
              value={localBoxStyle.borderColor ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalBoxStyle((prev) => ({ ...prev, borderColor: value === NULL_VALUE ? undefined : (value as string | undefined) }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localBoxStyle.borderColor ?? '없음'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>없음</SelectItem>
                {colorOptions.map((opt) => (
                  <SelectItem key={opt.name} value={opt.name}>
                    <span className="flex items-center gap-2">
                      <span
                        className="inline-block size-3 rounded-sm border border-border"
                        style={{ backgroundColor: cmykToHex(opt.cyan, opt.magenta, opt.yellow, opt.black) }}
                      />
                      {opt.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="border-t" />

          {/* 배경색 */}
          <div className="flex items-center gap-2">
            <Palette className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">배경</span>
            <Select
              disabled={disabled}
              value={localBoxStyle.backgroundColor ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalBoxStyle((prev) => ({ ...prev, backgroundColor: value === NULL_VALUE ? undefined : (value as string | undefined) }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localBoxStyle.backgroundColor ?? '없음'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>없음</SelectItem>
                {colorOptions.map((opt) => (
                  <SelectItem key={opt.name} value={opt.name}>
                    <span className="flex items-center gap-2">
                      <span
                        className="inline-block size-3 rounded-sm border border-border"
                        style={{ backgroundColor: cmykToHex(opt.cyan, opt.magenta, opt.yellow, opt.black) }}
                      />
                      {opt.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 배경색 투명도 */}
          <div className="flex items-center gap-2">
            <Droplet className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">배경 투명도</span>
            <Slider
              disabled={disabled}
              className="flex-1"
              min={0}
              max={100}
              step={1}
              value={[Math.round((localBoxStyle.backgroundOpacity ?? 1) * 100)]}
              onValueChange={(value) => {
                const pct = Array.isArray(value) ? value[0] : value;
                if (pct == null) return;
                setLocalBoxStyle((prev) => ({ ...prev, backgroundOpacity: pct / 100 }));
              }}
            />
            <span className="text-xs tabular-nums w-9 text-right shrink-0">
              {Math.round((localBoxStyle.backgroundOpacity ?? 1) * 100)}%
            </span>
          </div>

          <div className="border-t" />

          {/* position */}
          <div className="flex items-center gap-2">
            <AlignVerticalJustifyCenter className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">위치 모드</span>
            <Select
              disabled={disabled}
              value={localBoxStyle.position ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalBoxStyle((prev) => ({ ...prev, position: (value === NULL_VALUE ? undefined : value) as BoxPosition | undefined }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localBoxStyle.position != null
                    ? (BOX_POSITION_OPTIONS.find((o) => o.value === localBoxStyle.position)?.label ?? '정적 (컬럼 기반)')
                    : '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {BOX_POSITION_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* role */}
          <div className="flex items-center gap-2">
            <Tag className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">역할</span>
            <Select
              disabled={disabled}
              value={localBoxStyle.role ?? NULL_VALUE}
              onValueChange={(value) => {
                setLocalBoxStyle((prev) => ({ ...prev, role: value === NULL_VALUE ? undefined : (value as BoxRole | undefined) }));
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {localBoxStyle.role != null
                    ? (getRoleOptions(contentType, editorRole).find((o) => o.value === localBoxStyle.role)?.label ?? '없음')
                    : '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>선택안함</SelectItem>
                {getRoleOptions(contentType, editorRole).map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* zIndex */}
          <div className="flex items-center gap-2">
            <Layers className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground w-16 shrink-0">겹침순서</span>
            <UnitInput
              disabled={disabled}
              value={typingState.zIndex}
              onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'zIndex', v !== null ? Math.max(0, Math.min(v, Z_INDEX_MAX_LAYOUT)) : null)))}
              unit=""
              step={1}
              min={0}
              max={Z_INDEX_MAX_LAYOUT}
              showStepButtons
              className="flex-1"
            />
          </div>
          {editorRole === 'template' && (
            <div className="flex items-center gap-2">
              <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground w-16 shrink-0">우선순위</span>
              <UnitInput
                disabled={disabled}
                value={typingState.priority}
                onChange={nullableUnitChange((v) => setTypingState((prev) => setBoxTypingField(prev, 'priority', v)))}
                unit=""
                step={1}
                showStepButtons
                className="flex-1"
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}