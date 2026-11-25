import * as React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  RibbonGroup,
  RibbonLargeButton,
} from '@publix/ui';
import {
  ArrowUpFromLine,
  Bookmark,
  Copy,
  FileDigit,
  FilePlus2,
  FileText,
  Hash,
  Image as ImageIcon,
  Layers,
  Lock,
  LockOpen,
  LogOut,
  Ruler,
  Settings,
} from 'lucide-react';
import type { TextVariableKind } from 'layout-element/react';
import type { PartialFrameStyle } from '../dialog';

type MasterRibbonGroupProps = {
  selectedLayoutCount: number;
  lockupMemberSelected: boolean;
  frameStyle: PartialFrameStyle | undefined;
  onFrameStyleChange: (partial: PartialFrameStyle) => void;
  selectedFrameContentType?: 'frame' | 'image' | 'text-frame' | 'table' | null | undefined;
  onInsertTextVariable?: ((kind: TextVariableKind) => void) | undefined;
  onEditMasterOptions?: (() => void) | undefined;
  onEditMasterSpec?: (() => void) | undefined;
  onCreateMaster?: (() => void) | undefined;
  onDuplicateMaster?: (() => void) | undefined;
  onExitMasterEdit?: (() => void) | undefined;
};

const preventFocus = (e: React.MouseEvent): void => {
  e.preventDefault();
};

const MasterRibbonGroupImpl = ({
  selectedLayoutCount,
  lockupMemberSelected,
  frameStyle,
  onFrameStyleChange,
  selectedFrameContentType,
  onInsertTextVariable,
  onEditMasterOptions,
  onEditMasterSpec,
  onCreateMaster,
  onDuplicateMaster,
  onExitMasterEdit,
}: MasterRibbonGroupProps): React.ReactElement => {
  const frameDisabled = selectedLayoutCount === 0 || lockupMemberSelected;
  const allowOverride = frameStyle?.allowMasterOverride !== false;
  const isOverlay = frameStyle?.masterLayer === 'overlay';
  const isPrimaryText = frameStyle?.primaryFlow === 'text';
  const isPrimaryImage = frameStyle?.primaryFlow === 'image';

  return (
    <>
      <RibbonGroup label="마스터 페이지">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Settings className="size-6" />}
                label="마스터 옵션"
                onClick={onEditMasterOptions}
                disabled={!onEditMasterOptions}
              />
            )}
          />
          <TooltipContent>현재 마스터의 이름·접두사·기준 마스터·여백 및 단 설정 수정</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Ruler className="size-6" />}
                label="페이지 규격"
                onClick={onEditMasterSpec}
                disabled={!onEditMasterSpec}
              />
            )}
          />
          <TooltipContent>현재 마스터의 용지 크기·여백·도련 규격 수정</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<FilePlus2 className="size-6" />}
                label="새 마스터"
                onClick={onCreateMaster}
                disabled={!onCreateMaster}
              />
            )}
          />
          <TooltipContent>새 마스터 페이지 만들기</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Copy className="size-6" />}
                label="마스터 복제"
                onClick={onDuplicateMaster}
                disabled={!onDuplicateMaster}
              />
            )}
          />
          <TooltipContent>현재 편집 중인 마스터 페이지 복제</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<LogOut className="size-6" />}
                label="편집 종료"
                onClick={onExitMasterEdit}
                disabled={!onExitMasterEdit}
              />
            )}
          />
          <TooltipContent>마스터 편집을 마치고 일반 문서 편집으로 돌아가기</TooltipContent>
        </Tooltip>
      </RibbonGroup>

      <RibbonGroup label="마스터 레이어">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Layers className="size-6" />}
                label="바탕"
                active={!frameDisabled && !isOverlay}
                onClick={() => onFrameStyleChange({ masterLayer: 'underlay' })}
                disabled={frameDisabled}
              />
            )}
          />
          <TooltipContent>바탕 레이어 (일반 페이지 프레임 뒤에 배치)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<ArrowUpFromLine className="size-6" />}
                label="전면"
                active={!frameDisabled && isOverlay}
                onClick={() => onFrameStyleChange({ masterLayer: 'overlay' })}
                disabled={frameDisabled}
              />
            )}
          />
          <TooltipContent>전면 레이어 (일반 페이지 프레임 위에 배치 — 쪽번호·머리글용)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={allowOverride ? <LockOpen className="size-6" /> : <Lock className="size-6" />}
                label="해제 허용"
                active={!frameDisabled && allowOverride}
                onClick={() =>
                  onFrameStyleChange({
                    allowMasterOverride: allowOverride ? false : true,
                  })
                }
                disabled={frameDisabled || frameStyle?.primaryFlow !== undefined}
              />
            )}
          />
          <TooltipContent>
            {frameStyle?.primaryFlow !== undefined
              ? '기본 흐름(Primary) 지정 프레임은 항상 잠금 해제 허용됩니다'
              : '일반 페이지에서 마스터 항목 잠금 해제(Override) 허용 여부'}
          </TooltipContent>
        </Tooltip>
      </RibbonGroup>

      <RibbonGroup label="기본 흐름">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<FileText className="size-6" />}
                label="기본 텍스트"
                active={!frameDisabled && isPrimaryText}
                onClick={() =>
                  onFrameStyleChange({
                    primaryFlow: isPrimaryText ? undefined : 'text',
                  })
                }
                disabled={frameDisabled || selectedFrameContentType !== 'text-frame'}
              />
            )}
          />
          <TooltipContent>
            {selectedFrameContentType !== 'text-frame'
              ? '텍스트 프레임 1개 선택 시 지정할 수 있습니다'
              : '기본 텍스트 프레임(Primary Text Frame)으로 지정/해제'}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<ImageIcon className="size-6" />}
                label="기본 이미지"
                active={!frameDisabled && isPrimaryImage}
                onClick={() =>
                  onFrameStyleChange({
                    primaryFlow: isPrimaryImage ? undefined : 'image',
                  })
                }
                disabled={frameDisabled || selectedFrameContentType !== 'image'}
              />
            )}
          />
          <TooltipContent>
            {selectedFrameContentType !== 'image'
              ? '이미지 프레임 1개 선택 시 지정할 수 있습니다'
              : '기본 이미지 프레임(Primary Image Frame)으로 지정/해제'}
          </TooltipContent>
        </Tooltip>
      </RibbonGroup>

      <RibbonGroup label="동적 변수">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Hash className="size-6" />}
                label="쪽번호"
                onMouseDown={preventFocus}
                onClick={() => onInsertTextVariable?.('pageNumber')}
                disabled={!onInsertTextVariable}
              />
            )}
          />
          <TooltipContent>현재 페이지 번호 변수 토큰(#) 삽입 (텍스트 편집 커서 필요)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<FileDigit className="size-6" />}
                label="전체 쪽수"
                onMouseDown={preventFocus}
                onClick={() => onInsertTextVariable?.('pageCount')}
                disabled={!onInsertTextVariable}
              />
            )}
          />
          <TooltipContent>전체 페이지 수 변수 토큰(##) 삽입 (텍스트 편집 커서 필요)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Bookmark className="size-6" />}
                label="섹션명"
                onMouseDown={preventFocus}
                onClick={() => onInsertTextVariable?.('sectionName')}
                disabled={!onInsertTextVariable}
              />
            )}
          />
          <TooltipContent>현재 챕터/섹션 이름 변수 토큰(§) 삽입 (텍스트 편집 커서 필요)</TooltipContent>
        </Tooltip>
      </RibbonGroup>
    </>
  );
};

export const MasterRibbonGroup = React.memo(MasterRibbonGroupImpl);
