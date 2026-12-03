import * as React from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  RibbonComboBox,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from '@publix/ui';
import { MoreHorizontal } from 'lucide-react';
import { styleNamesEqual } from '../util/layout-editor-utils';

export type StyleOptionItem = { value: string; label: string };

const NONE_VALUE = '__none__';

export type StyleComboModel = {
  displayOptions: StyleOptionItem[];
  value: string | null;
  isDangling: boolean;
};

/**
 * 명명 스타일 콤보 4상태 모델(비활성/없음/참조(+)/혼합/D′ dangling)을 계산한다.
 * 리본·상시 패널·다이얼로그가 단일 소스로 공유한다.
 */
export const buildStyleComboModel = (
  options: readonly StyleOptionItem[],
  name: string | null | undefined,
  mixed: boolean,
  override: boolean,
): StyleComboModel => {
  const displayOptions = options.map((o) => ({
    value: o.value,
    label:
      override && name !== undefined && name !== null && styleNamesEqual(o.value, name)
        ? `${o.label}+`
        : o.label,
  }));
  const isDangling =
    name !== undefined &&
    name !== null &&
    name !== '' &&
    !mixed &&
    !options.some((o) => styleNamesEqual(o.value, name));
  if (isDangling && name) {
    displayOptions.push({ value: name, label: `${name} ⚠ (찾을 수 없음)` });
  }
  let value: string | null = null;
  if (mixed) {
    value = '';
  } else if (name !== undefined && name !== null) {
    const matched = options.find((o) => styleNamesEqual(o.value, name));
    value = matched?.value ?? name;
  }
  return { displayOptions, value, isDangling };
};

export type NamedStyleSelectorProps = {
  /** 선택 가능한 스타일 옵션 목록 */
  options: readonly StyleOptionItem[];
  /** 현재 참조된 스타일 이름 (`undefined`: 선택없음, `null`: 참조없음, `string`: 참조이름) */
  styleName: string | null | undefined;
  /** 다중 선택 시 서로 다른 스타일 참조 여부 */
  mixed?: boolean;
  /** 로컬 오버라이드 존재 여부 (`+` 표시) */
  override?: boolean;
  /** 스타일 참조 변경 콜백 (`null`이면 `[스타일없음]`) */
  onStyleNameChange: (name: string | null) => void;
  /** 비활성 여부 */
  disabled?: boolean;
  /** 스타일 종류 (`character`일 때 '다음 스타일과 함께 적용' 메뉴 숨김) */
  styleType?: 'paragraph' | 'character';
  /** 표시 모드: 'select'(다이얼로그/사이드바) | 'ribbon'(리본 컴팩트 콤보) */
  variant?: 'select' | 'ribbon';
  /** 라벨 (select 모드에서 선택적 표시) */
  label?: string;
  /** 빈 상태 placeholder */
  placeholder?: string;
  /** `[스타일없음]` 라벨 (기본 '[스타일없음]') */
  nullLabel?: string;
  /** 폭 클래스 (예: 'w-28', 'flex-1') */
  widthClass?: string;
  /** Select 닫힘 시 포커스 복원 콜백 (리본용) */
  onSelectClose?: () => void;
  onMouseDown?: (e: React.MouseEvent) => void;
  /** `...` 액션 메뉴 표시 여부 */
  showActionsMenu?: boolean;
  onClearOverrides?: () => void;
  onRedefineStyle?: () => void;
  onApplyStyleThenNext?: (name: string) => void;
  hasNextStyle?: boolean;
  onOpenStyleManager?: () => void;
  onOpenColorManager?: () => void;
  /** 테스트 식별자 prefix */
  testIdPrefix?: string;
  className?: string;
};

/**
 * 명명 스타일(문단/문자) 4상태 선택기 + `...` 액션 메뉴.
 */
export const NamedStyleSelector = ({
  options,
  styleName,
  mixed = false,
  override = false,
  onStyleNameChange,
  disabled = false,
  styleType = 'paragraph',
  variant = 'select',
  label,
  placeholder,
  nullLabel = '[스타일없음]',
  widthClass,
  onSelectClose,
  onMouseDown,
  showActionsMenu = false,
  onClearOverrides,
  onRedefineStyle,
  onApplyStyleThenNext,
  hasNextStyle = false,
  onOpenStyleManager,
  onOpenColorManager,
  testIdPrefix,
  className,
}: NamedStyleSelectorProps): React.ReactElement => {
  const { displayOptions, value } = React.useMemo(
    () => buildStyleComboModel(options, styleName, mixed, override),
    [options, styleName, mixed, override],
  );

  const defaultPlaceholder = placeholder ?? (styleType === 'character' ? '문자 스타일' : '문단 스타일');
  const resolvedPlaceholder = mixed ? '' : styleName === null ? nullLabel : defaultPlaceholder;

  const selectedLabel = React.useMemo((): string => {
    if (mixed) return '혼합';
    if (value === null || value === '') return nullLabel;
    const matched = displayOptions.find((o) => o.value === value);
    return matched?.label ?? value;
  }, [mixed, value, nullLabel, displayOptions]);

  const handleOpenChange = React.useCallback(
    (open: boolean): void => {
      if (!open) onSelectClose?.();
    },
    [onSelectClose],
  );

  const actionsTriggerTestId = testIdPrefix
    ? `${testIdPrefix}-actions-trigger`
    : styleType === 'character'
      ? 'character-style-actions-trigger'
      : 'paragraph-style-actions-trigger';

  const canClear = !disabled && override && Boolean(onClearOverrides);
  const canRedefine = !disabled && override && Boolean(styleName) && !mixed && Boolean(onRedefineStyle);
  const canApplyNext =
    styleType === 'paragraph' &&
    !disabled &&
    Boolean(styleName) &&
    !mixed &&
    hasNextStyle &&
    Boolean(onApplyStyleThenNext);

  return (
    <div className={cn('flex items-center gap-1 min-w-0', className)}>
      {label !== undefined && (
        <span className="text-xs text-right text-muted-foreground shrink-0 whitespace-nowrap mr-1 w-20">{label}</span>
      )}
      {variant === 'ribbon' ? (
        <RibbonComboBox
          value={value}
          onValueChange={(v) => onStyleNameChange(v)}
          options={displayOptions}
          nullable={true}
          nullLabel={nullLabel}
          placeholder={resolvedPlaceholder}
          disabled={disabled}
          onOpenChange={handleOpenChange}
          {...(onMouseDown !== undefined && { onMouseDown })}
          widthClass={widthClass ?? 'w-28'}
        />
      ) : (
        <Select
          disabled={disabled}
          value={value === null ? NONE_VALUE : value}
          onOpenChange={handleOpenChange}
          onValueChange={(v): void => {
            if (v === null || v === NONE_VALUE) {
              onStyleNameChange(null);
            } else {
              onStyleNameChange(v);
            }
          }}
        >
          <SelectTrigger
            className={cn('h-7 text-xs min-w-0', widthClass ?? 'flex-1')}
            {...(testIdPrefix !== undefined && { 'data-testid': `${testIdPrefix}-trigger` })}
            {...(onMouseDown !== undefined && { onMouseDown })}
          >
            <SelectValue placeholder={resolvedPlaceholder}>{selectedLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE_VALUE}>{nullLabel}</SelectItem>
            {displayOptions.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {showActionsMenu && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                className={cn('h-6 w-5 shrink-0', variant === 'ribbon' && '-ml-1')}
                data-testid={actionsTriggerTestId}
                aria-label={styleType === 'character' ? '문자 스타일 옵션' : '문단 스타일 옵션'}
              >
                <MoreHorizontal className="size-3.5" />
              </Button>
            )}
          />
          <DropdownMenuContent align="start" side="bottom" className="w-52">
            {onClearOverrides && (
              <DropdownMenuItem
                data-testid={
                  styleType === 'character'
                    ? 'clear-character-overrides-item'
                    : 'clear-paragraph-overrides-item'
                }
                disabled={!canClear}
                onClick={() => onClearOverrides()}
              >
                {styleType === 'character' ? '문자 오버라이드 지우기' : '오버라이드 지우기'}
              </DropdownMenuItem>
            )}
            {onRedefineStyle && (
              <DropdownMenuItem
                data-testid={
                  styleType === 'character'
                    ? 'redefine-character-style-item'
                    : 'redefine-paragraph-style-item'
                }
                disabled={!canRedefine}
                onClick={() => onRedefineStyle()}
              >
                {styleType === 'character'
                  ? '현재 서식으로 문자 스타일 재정의'
                  : '현재 서식으로 스타일 재정의'}
              </DropdownMenuItem>
            )}
            {styleType === 'paragraph' && onApplyStyleThenNext && (
              <DropdownMenuItem
                data-testid="apply-style-then-next-item"
                disabled={!canApplyNext}
                onClick={() => {
                  if (styleName) onApplyStyleThenNext(styleName);
                }}
              >
                다음 스타일과 함께 적용
              </DropdownMenuItem>
            )}
            {(onOpenStyleManager || onOpenColorManager) && (
              <>
                <DropdownMenuSeparator />
                {onOpenStyleManager && (
                  <DropdownMenuItem
                    data-testid={
                      styleType === 'character'
                        ? 'open-character-style-manager-item'
                        : 'open-paragraph-style-manager-item'
                    }
                    onClick={() => onOpenStyleManager()}
                  >
                    {styleType === 'character' ? '문자 스타일 관리...' : '문단 스타일 관리...'}
                  </DropdownMenuItem>
                )}
                {onOpenColorManager && (
                  <DropdownMenuItem
                    data-testid="open-cmyk-swatch-from-style-item"
                    onClick={() => onOpenColorManager()}
                  >
                    색상 관리...
                  </DropdownMenuItem>
                )}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
};
