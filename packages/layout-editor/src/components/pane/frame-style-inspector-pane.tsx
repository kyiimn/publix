import * as React from 'react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  ToggleGroup,
  ToggleGroupItem,
  TooltipProvider,
} from '@publix/ui';
import { ChevronDown, ChevronRight, Circle, Square } from 'lucide-react';
import type { FramePosition, FrameShape } from 'layout-element/react';
import { useResolvedColorOptions } from '../../contexts';
import { useEditorPanelState } from '../panel/panels-state-context';
import {
  FrameBorderSection,
  FrameFillOpacitySection,
  FrameLineSection,
  FrameMetaSection,
  FramePaddingSection,
  FrameTransformSection,
  type LayoutEditorRole,
  type PartialFrameStyle,
} from '../frame';
import type { FrameDimensions } from '../util/layout-editor-utils';

type FrameInspectorPersistedState = {
  transformOpen?: boolean;
  borderOpen?: boolean;
  paddingOpen?: boolean;
  fillOpen?: boolean;
  metaOpen?: boolean;
};

export type FrameStyleInspectorPaneProps = {
  frameStyle: PartialFrameStyle | undefined;
  onFrameStyleChange: (patch: PartialFrameStyle) => void;
  frameDimensions?: FrameDimensions;
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  contentType: 'image' | 'text-frame' | 'table' | null | undefined;
  editorRole: LayoutEditorRole | undefined;
  frameCount: number;
  lockupSelected?: boolean;
  isMasterEditing?: boolean;
  resourcesVersion?: number;
};

const getSelectionLabel = (
  frameStyle: PartialFrameStyle | undefined,
  frameCount: number,
): string => {
  if (!frameStyle || frameCount === 0) return '선택 없음';
  if (frameCount > 1) return `${frameCount}개 프레임 선택됨`;
  const shape = frameStyle.shape ?? 'rect';
  if (shape === 'line') return '직선';
  if (shape === 'ellipse') return '타원 프레임';
  return '사각형 프레임';
};

/**
 * InDesign Properties 방식의 사이드바 상시 프레임 속성 인스펙터 패널.
 * 선택된 프레임의 위치·크기·여백·테두리·선·배경·레이어 속성을 실시간으로 편집한다.
 */
export const FrameStyleInspectorPane = ({
  frameStyle,
  onFrameStyleChange,
  frameDimensions,
  onFrameDimensionChange,
  contentType,
  editorRole,
  frameCount,
  lockupSelected = false,
  isMasterEditing = false,
  resourcesVersion = 0,
}: FrameStyleInspectorPaneProps): React.ReactElement => {
  const idPrefix = React.useId();
  const colorOptions = useResolvedColorOptions(true, resourcesVersion);
  const { state: panelStateRaw, setState: setPanelState } =
    useEditorPanelState<FrameInspectorPersistedState>('frame-props');
  const panelState = panelStateRaw ?? {};

  const hasPadding = Boolean(
    frameStyle &&
      ((frameStyle.paddingTop ?? 0) > 0 ||
        (frameStyle.paddingRight ?? 0) > 0 ||
        (frameStyle.paddingBottom ?? 0) > 0 ||
        (frameStyle.paddingLeft ?? 0) > 0),
  );

  const transformOpen = panelState.transformOpen ?? true;
  const borderOpen = panelState.borderOpen ?? true;
  const paddingOpen = panelState.paddingOpen ?? hasPadding;
  const fillOpen = panelState.fillOpen ?? true;
  const metaOpen = panelState.metaOpen ?? false;

  const isLine = (frameStyle?.shape ?? 'rect') === 'line';
  const disabled = frameStyle === undefined || lockupSelected;
  const allowUnset = frameCount !== 1;
  const showNullOption = frameCount !== 1;

  return (
    <TooltipProvider>
      <div className="flex h-full flex-col overflow-hidden bg-background" data-testid="frame-style-inspector-pane">
        {/* 고정 상단: 선택 요약 */}
        <div className="shrink-0 border-b bg-muted/20 px-2.5 py-2 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              프레임 속성
            </span>
            <span className="text-[11px] font-medium text-foreground">
              {getSelectionLabel(frameStyle, frameCount)}
            </span>
          </div>
          {frameStyle !== undefined && (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              {!isLine ? (
                <ToggleGroup
                  multiple={false}
                  value={frameStyle.shape ? [frameStyle.shape] : allowUnset ? [] : ['rect']}
                  onValueChange={(vals) => {
                    const next = vals[0] as FrameShape | undefined;
                    if (next) onFrameStyleChange({ shape: next });
                  }}
                  disabled={disabled}
                >
                  <ToggleGroupItem value="rect" aria-label="빠른 모양: 사각형" className="h-6 px-2 text-[11px] gap-1">
                    <Square className="size-3" />
                    <span>사각형</span>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="ellipse" aria-label="빠른 모양: 타원" className="h-6 px-2 text-[11px] gap-1">
                    <Circle className="size-3" />
                    <span>타원</span>
                  </ToggleGroupItem>
                </ToggleGroup>
              ) : (
                <span className="text-[11px] text-muted-foreground">직선 객체</span>
              )}
              <ToggleGroup
                multiple={false}
                value={frameStyle.position ? [frameStyle.position] : []}
                onValueChange={(vals) => {
                  const next = vals[0] as FramePosition | undefined;
                  if (next) onFrameStyleChange({ position: next });
                }}
                disabled={disabled}
              >
                <ToggleGroupItem value="static" aria-label="빠른 위치 기준: 정적" className="h-6 px-2 text-[11px]">
                  정적
                </ToggleGroupItem>
                <ToggleGroupItem value="absolute" aria-label="빠른 위치 기준: 절대" className="h-6 px-2 text-[11px]">
                  절대
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          )}
          {lockupSelected && frameStyle !== undefined && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              묶음 구성 요소는 개별 프레임 속성을 편집할 수 없습니다.
            </p>
          )}
        </div>

        {/* 스크롤 본문 */}
        {frameStyle === undefined ? (
          <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-muted-foreground">
            프레임을 선택하면 위치·테두리·배경·레이어 속성이 표시됩니다.
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto divide-y">
            {/* 변형·배치 */}
            <Collapsible
              open={transformOpen}
              onOpenChange={(open) => setPanelState({ ...panelState, transformOpen: open })}
              className="p-2.5"
            >
              <CollapsibleTrigger className="flex w-full items-center justify-between py-1 text-xs font-semibold text-foreground">
                <span>변형·배치</span>
                {transformOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <FrameTransformSection
                  frameStyle={frameStyle}
                  onFrameStyleChange={onFrameStyleChange}
                  frameDimensions={frameDimensions}
                  onFrameDimensionChange={onFrameDimensionChange}
                  disabled={disabled}
                  allowUnset={allowUnset}
                  showNullOption={showNullOption}
                  hidePositionControl
                  layout="compact"
                  idPrefix={`${idPrefix}-transform`}
                />
              </CollapsibleContent>
            </Collapsible>

            {/* 테두리·모양 또는 선·화살표 */}
            <Collapsible
              open={borderOpen}
              onOpenChange={(open) => setPanelState({ ...panelState, borderOpen: open })}
              className="p-2.5"
            >
              <CollapsibleTrigger className="flex w-full items-center justify-between py-1 text-xs font-semibold text-foreground">
                <span>{isLine ? '선·화살표' : '테두리·모양'}</span>
                {borderOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                {isLine ? (
                  <FrameLineSection
                    frameStyle={frameStyle}
                    onFrameStyleChange={onFrameStyleChange}
                    colorOptions={colorOptions}
                    disabled={disabled}
                    allowUnset={allowUnset}
                    layout="compact"
                    idPrefix={`${idPrefix}-line`}
                  />
                ) : (
                  <FrameBorderSection
                    frameStyle={frameStyle}
                    onFrameStyleChange={onFrameStyleChange}
                    colorOptions={colorOptions}
                    disabled={disabled}
                    allowUnset={allowUnset}
                    layout="compact"
                    idPrefix={`${idPrefix}-border`}
                  />
                )}
              </CollapsibleContent>
            </Collapsible>

            {/* 안쪽 여백 (직선 제외) */}
            {!isLine && (
              <Collapsible
                open={paddingOpen}
                onOpenChange={(open) => setPanelState({ ...panelState, paddingOpen: open })}
                className="p-2.5"
              >
                <CollapsibleTrigger className="flex w-full items-center justify-between py-1 text-xs font-semibold text-foreground">
                  <span>안쪽 여백</span>
                  {paddingOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-2">
                  <FramePaddingSection
                    frameStyle={frameStyle}
                    onFrameStyleChange={onFrameStyleChange}
                    disabled={disabled}
                    allowUnset={allowUnset}
                    layout="compact"
                    idPrefix={`${idPrefix}-padding`}
                  />
                </CollapsibleContent>
              </Collapsible>
            )}

            {/* 배경·투명도 */}
            <Collapsible
              open={fillOpen}
              onOpenChange={(open) => setPanelState({ ...panelState, fillOpen: open })}
              className="p-2.5"
            >
              <CollapsibleTrigger className="flex w-full items-center justify-between py-1 text-xs font-semibold text-foreground">
                <span>{isLine ? '투명도' : '배경·투명도'}</span>
                {fillOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <FrameFillOpacitySection
                  frameStyle={frameStyle}
                  onFrameStyleChange={onFrameStyleChange}
                  colorOptions={colorOptions}
                  disabled={disabled}
                  allowUnset={allowUnset}
                  layout="compact"
                  idPrefix={`${idPrefix}-fill`}
                />
              </CollapsibleContent>
            </Collapsible>

            {/* 속성·레이어 */}
            <Collapsible
              open={metaOpen}
              onOpenChange={(open) => setPanelState({ ...panelState, metaOpen: open })}
              className="p-2.5"
            >
              <CollapsibleTrigger className="flex w-full items-center justify-between py-1 text-xs font-semibold text-foreground">
                <span>속성·레이어</span>
                {metaOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <FrameMetaSection
                  frameStyle={frameStyle}
                  onFrameStyleChange={onFrameStyleChange}
                  contentType={contentType}
                  editorRole={editorRole}
                  frameCount={frameCount}
                  isMasterEditing={isMasterEditing}
                  disabled={disabled}
                  allowUnset={allowUnset}
                  layout="compact"
                  idPrefix={`${idPrefix}-meta`}
                />
              </CollapsibleContent>
            </Collapsible>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
};
