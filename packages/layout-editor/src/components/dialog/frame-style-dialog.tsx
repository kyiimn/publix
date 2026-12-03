import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@publix/ui';
import { useResolvedColorOptions } from '../../contexts';
import {
  FrameStyleCategoryEditor,
  useFrameDraftState,
  type LayoutEditorRole,
  type PartialFrameStyle,
} from '../frame';
import type { FrameDimensions } from '../util/layout-editor-utils';

export type FrameStyleDialogProps = {
  /** 선택된 프레임들의 병합된 프레임 스타일. undefined면 비활성화. */
  frameStyle: PartialFrameStyle | undefined;
  /** 확인 시 프레임 스타일 변경을 일괄 적용할 콜백. */
  onFrameStyleChange: (style: PartialFrameStyle) => void;
  /** 선택된 프레임의 위치·크기 정보 (선택적). */
  frameDimensions?: FrameDimensions;
  /** 확인 시 위치·크기 변경을 적용할 콜백 (선택적). */
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  /** 선택된 프레임의 content 타입. null이면 빈 프레임. */
  contentType: 'image' | 'text-frame' | 'table' | null | undefined;
  /** LayoutEditor의 역할. */
  editorRole: LayoutEditorRole | undefined;
  /** 현재 선택된 프레임 개수. 1개일 때 "선택안함" 옵션을 숨긴다. */
  frameCount: number;
  /** Dialog 열림 상태. */
  open: boolean;
  /** Dialog 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /** lockup 선택 시 개별 프레임 속성 편집을 비활성화한다. */
  lockupSelected?: boolean;
  /** 마스터 편집 모드일 때 마스터 레이어(`underlay`/`overlay`) 선택을 노출한다. */
  isMasterEditing?: boolean;
  /** 선택 대상의 고유 키. 선택 대상이 바뀌거나 다이얼로그가 열릴 때 로컬 상태를 동기화한다. */
  selectionKey: string;
};

/**
 * InDesign Style Options 방식의 프레임 속성 편집 Dialog.
 * 확인 버튼을 통해 변경된 필드만 일괄 반영한다.
 */
export const FrameStyleDialog = ({
  frameStyle: frameStyleProp,
  onFrameStyleChange,
  frameDimensions,
  onFrameDimensionChange,
  contentType,
  editorRole,
  frameCount,
  open,
  onOpenChange,
  selectionKey,
  lockupSelected = false,
  isMasterEditing = false,
}: FrameStyleDialogProps): React.ReactElement => {
  const disabled = frameStyleProp === undefined || lockupSelected;
  const colorOptions = useResolvedColorOptions(open);

  const {
    draft,
    dimensionPatch,
    patchFrameStyle,
    patchDimension,
    resetCategory,
    buildConfirmPatch,
  } = useFrameDraftState({
    initialFrameStyle: frameStyleProp,
    open,
    selectionKey,
    isMasterEditing,
  });

  const isLine = (draft.shape ?? 'rect') === 'line';

  const mergedDimensions: FrameDimensions = React.useMemo(() => {
    if (!frameDimensions) return undefined;
    return {
      ...frameDimensions,
      ...(dimensionPatch.x !== undefined && { x: dimensionPatch.x }),
      ...(dimensionPatch.y !== undefined && { y: dimensionPatch.y }),
      ...(dimensionPatch.w !== undefined && { w: dimensionPatch.w }),
      ...(dimensionPatch.h !== undefined && { h: dimensionPatch.h }),
    };
  }, [frameDimensions, dimensionPatch]);

  const handleConfirm = React.useCallback((): void => {
    const patch = buildConfirmPatch();
    if (Object.keys(patch).length > 0) {
      onFrameStyleChange(patch);
    }
    if (onFrameDimensionChange) {
      for (const field of ['x', 'y', 'w', 'h'] as const) {
        const val = dimensionPatch[field];
        if (val !== undefined) {
          onFrameDimensionChange(field, val);
        }
      }
    }
    onOpenChange(false);
  }, [buildConfirmPatch, onFrameStyleChange, onFrameDimensionChange, dimensionPatch, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col gap-3">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            {isLine ? '선 속성' : '프레임 속성'}
          </DialogTitle>
        </DialogHeader>
        <div className="flex-1 min-h-0 overflow-y-auto">
          <FrameStyleCategoryEditor
            frameStyle={draft}
            onFrameStyleChange={patchFrameStyle}
            colorOptions={colorOptions}
            contentType={contentType}
            editorRole={editorRole}
            frameCount={frameCount}
            frameDimensions={mergedDimensions}
            onFrameDimensionChange={onFrameDimensionChange ? patchDimension : undefined}
            disabled={disabled}
            allowUnset={frameCount !== 1}
            isMasterEditing={isMasterEditing}
            initialCategory={isLine ? 'line' : 'border'}
            onResetCategory={resetCategory}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
