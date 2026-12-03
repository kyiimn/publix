import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
} from '@publix/ui';
import { Layers, ShieldAlert, Tag } from 'lucide-react';
import { Z_INDEX_MAX_LAYOUT, type FrameRole } from 'layout-element/react';
import { NULL_VALUE } from '../../text-style';
import { getRoleOptions, type LayoutEditorRole } from '../frame-role';
import { clampZIndex, type PartialFrameStyle } from '../frame-style';
import { nullableUnitChange, type FrameSectionCommonProps } from './frame-section-shared';

export type FrameMetaSectionProps = FrameSectionCommonProps & {
  frameStyle: PartialFrameStyle;
  onFrameStyleChange: (patch: PartialFrameStyle) => void;
  contentType: 'image' | 'text-frame' | 'table' | null | undefined;
  editorRole: LayoutEditorRole | undefined;
  frameCount: number;
  isMasterEditing?: boolean;
};

/**
 * 속성·레이어 섹션 — 역할, 겹침순서(zIndex), 템플릿 우선순위, 마스터 레이어/해제/기본흐름.
 */
export const FrameMetaSection = ({
  frameStyle,
  onFrameStyleChange,
  contentType,
  editorRole,
  frameCount,
  isMasterEditing = false,
  disabled = false,
  allowUnset = false,
  layout = 'form',
  idPrefix,
}: FrameMetaSectionProps): React.ReactElement => {
  const autoId = React.useId();
  const prefix = idPrefix ?? autoId;
  const showNullOption = allowUnset || frameCount !== 1;
  const roleOptions = getRoleOptions(contentType, editorRole);
  const gridClass = layout === 'compact' ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5';

  return (
    <div className={gridClass}>
      <div className="flex items-center gap-2 min-w-0">
        <Tag className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">역할</span>
        <Select
          disabled={disabled}
          value={frameStyle.role ?? NULL_VALUE}
          onValueChange={(value) => {
            onFrameStyleChange({
              role: value === NULL_VALUE ? undefined : (value as FrameRole),
            });
          }}
        >
          <SelectTrigger aria-label="프레임 역할" className="flex-1 min-w-0">
            <SelectValue>
              <span className="truncate">
                {frameStyle.role != null
                  ? (roleOptions.find((o) => o.value === frameStyle.role)?.label ?? '없음')
                  : '선택안함'}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
            {roleOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-2 min-w-0">
        <Layers className="size-3.5 shrink-0 text-muted-foreground" />
        <label htmlFor={`${prefix}-zindex`} className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">겹침순서</label>
        <UnitInput
          id={`${prefix}-zindex`}
          disabled={disabled}
          value={frameStyle.zIndex ?? null}
          onChange={nullableUnitChange((v) => {
            if (v !== null) {
              onFrameStyleChange({ zIndex: clampZIndex(v) });
            }
          })}
          unit=""
          step={1}
          min={0}
          max={Z_INDEX_MAX_LAYOUT}
          showStepButtons2={layout === 'form'}
          className="flex-1 min-w-0"
        />
      </div>

      {editorRole === 'template' && (
        <div className="flex items-center gap-2 min-w-0">
          <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" />
          <label htmlFor={`${prefix}-priority`} className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">우선순위</label>
          <UnitInput
            id={`${prefix}-priority`}
            disabled={disabled}
            value={frameStyle.priority ?? null}
            onChange={nullableUnitChange((v) => {
              if (v !== null) {
                onFrameStyleChange({ priority: v });
              }
            })}
            unit=""
            step={1}
            showStepButtons2={layout === 'form'}
            className="flex-1 min-w-0"
          />
        </div>
      )}

      {isMasterEditing && (
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">마스터 레이어</span>
          <Select
            disabled={disabled}
            value={frameStyle.masterLayer ?? NULL_VALUE}
            onValueChange={(value) => {
              onFrameStyleChange({
                masterLayer: value === NULL_VALUE ? undefined : (value as 'underlay' | 'overlay'),
              });
            }}
          >
            <SelectTrigger aria-label="마스터 레이어" className="flex-1 min-w-0">
              <SelectValue>
                <span className="truncate">
                  {frameStyle.masterLayer === 'overlay'
                    ? '전면 (일반 프레임 위)'
                    : frameStyle.masterLayer === 'underlay'
                      ? '바탕 (일반 프레임 뒤)'
                      : '선택안함'}
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              <SelectItem value="underlay">바탕 (일반 프레임 뒤)</SelectItem>
              <SelectItem value="overlay">전면 (일반 프레임 위)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {isMasterEditing && (
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">해제 허용</span>
          <Select
            disabled={disabled || frameStyle.primaryFlow !== undefined}
            value={
              frameStyle.primaryFlow !== undefined
                ? 'true'
                : frameStyle.allowMasterOverride === undefined
                  ? NULL_VALUE
                  : frameStyle.allowMasterOverride
                    ? 'true'
                    : 'false'
            }
            onValueChange={(value) => {
              onFrameStyleChange({
                allowMasterOverride: value === NULL_VALUE ? undefined : value === 'true',
              });
            }}
          >
            <SelectTrigger aria-label="해제 허용" className="flex-1 min-w-0">
              <SelectValue>
                <span className="truncate">
                  {frameStyle.primaryFlow !== undefined
                    ? '허용 (기본 흐름 고정)'
                    : frameStyle.allowMasterOverride === false
                      ? '차단 (페이지에서 해제 불가)'
                      : frameStyle.allowMasterOverride === true
                        ? '허용 (기본)'
                        : '선택안함'}
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              <SelectItem value="true">허용 (기본)</SelectItem>
              <SelectItem value="false">차단 (페이지에서 해제 불가)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {isMasterEditing && frameCount === 1 && (contentType === 'text-frame' || contentType === 'image') && (
        <div className="flex items-center gap-2 min-w-0">
          <Tag className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">기본 흐름</span>
          <Select
            disabled={disabled}
            value={frameStyle.primaryFlow ?? NULL_VALUE}
            onValueChange={(value) => {
              const nextFlow = value === NULL_VALUE ? undefined : (value as 'text' | 'image');
              onFrameStyleChange({
                primaryFlow: nextFlow,
                ...(nextFlow !== undefined && { allowMasterOverride: true }),
              });
            }}
          >
            <SelectTrigger aria-label="기본 흐름" className="flex-1 min-w-0">
              <SelectValue>
                <span className="truncate">
                  {frameStyle.primaryFlow === 'text'
                    ? '기본 텍스트'
                    : frameStyle.primaryFlow === 'image'
                      ? '기본 이미지'
                      : '없음'}
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NULL_VALUE}>없음</SelectItem>
              {contentType === 'text-frame' && (
                <SelectItem value="text">기본 텍스트</SelectItem>
              )}
              {contentType === 'image' && (
                <SelectItem value="image">기본 이미지</SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
};
