import * as React from 'react';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  cmykToHex,
} from '@publix/ui';
import { useEditorFeatures } from '../features/features-context';
import { useDocumentResources } from '../../contexts';
import type { RibbonColorOption } from './shared';

export type RibbonColorMenuItemsProps = {
  /** 현재 문서의 CMYK 색상 옵션 목록 */
  colorOptions: readonly RibbonColorOption[];
  /** 색상 선택 시 호출되는 콜백 */
  onSelectColor: (name: string) => void;
  /** '없음' 항목을 표시할 때 호출되는 콜백 (미지정 시 '없음' 미표시) */
  onClearColor?: () => void;
  /** '색상(CMYK) 관리...' 메뉴 항목의 선택적 data-testid */
  managerTestId?: string;
};

/**
 * 리본 색상 드롭다운 메뉴 공통 본문 컴포넌트.
 *
 * 선택적 '없음' 항목, 문서 색상 스와치 목록(0개일 때 빈 상태 안내),
 * 및 `styleAndColorEditing` 피처 활성 시 '색상(CMYK) 관리...' 진입점을 일관되게 렌더링한다.
 */
export const RibbonColorMenuItems = ({
  colorOptions,
  onSelectColor,
  onClearColor,
  managerTestId,
}: RibbonColorMenuItemsProps): React.ReactElement => {
  const { styleAndColorEditing: styleAndColorEditingFlag } = useEditorFeatures();
  const docResources = useDocumentResources();
  const styleAndColorEditing = styleAndColorEditingFlag !== false;

  return (
    <>
      {onClearColor && (
        <DropdownMenuItem onClick={onClearColor}>
          <span className="inline-block size-4 border border-dashed border-border" />
          <span>없음</span>
        </DropdownMenuItem>
      )}
      {colorOptions.length === 0 ? (
        <div className="px-2 py-1.5 text-xs text-muted-foreground">
          등록된 색상이 없습니다
        </div>
      ) : (
        colorOptions.map((c) => (
          <DropdownMenuItem
            key={c.name}
            onClick={() => onSelectColor(c.name)}
          >
            <span
              className="inline-block size-4 border border-border"
              style={{ backgroundColor: cmykToHex(c.cyan, c.magenta, c.yellow, c.black) }}
            />
            <span>{c.name}</span>
          </DropdownMenuItem>
        ))
      )}
      {styleAndColorEditing && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            {...(managerTestId !== undefined && { 'data-testid': managerTestId })}
            onClick={() => docResources.openCmykSwatchDialog?.()}
          >
            색상(CMYK) 관리...
          </DropdownMenuItem>
        </>
      )}
    </>
  );
};
