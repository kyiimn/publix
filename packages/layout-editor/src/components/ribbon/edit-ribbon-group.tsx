import * as React from 'react';
import {
  RibbonButton,
  RibbonRow,
  RibbonStack,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Kbd,
  KbdGroup,
} from '@publix/ui';
import { Undo2, Redo2, Copy, ClipboardPaste } from 'lucide-react';
import { SearchIcon } from '../../icons';

type EditRibbonGroupProps = {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** 선택된 프레임이 있거나 텍스트 편집 중이어서 복사할 수 있는지 여부. */
  canCopy: boolean;
  onCopy: () => void;
  onPaste: () => void;
  /** 찾기/바꾸기 다이얼로그 열기. 미지정 시 버튼 미렌더. */
  onFindReplace?: () => void;
};

/**
 * 홈 리본의 편집 그룹 — 실행 취소/다시 실행과 복사/붙여넣기 버튼을 렌더링한다.
 *
 * 복사/붙여넣기는 시스템 클립보드를 사용한다. 레이아웃에서는 프레임 단위로 동작하고
 * (붙여넣기는 Place Gun에 장전된 뒤 문서 클릭으로 배치), 텍스트 편집 중에는 선택
 * 텍스트를 일반 텍스트로 복사·붙여넣는다.
 *
 * @param props - {@link EditRibbonGroupProps}
 * @returns 편집 그룹 JSX
 * @throws 없음 — 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * <EditRibbonGroup
 *   canUndo={canUndo}
 *   canRedo={canRedo}
 *   onUndo={handleUndo}
 *   onRedo={handleRedo}
 *   canCopy={hasSelection}
 *   onCopy={handleCopy}
 *   onPaste={handlePaste}
 * />
 * ```
 */
const EditRibbonGroupImpl = ({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  canCopy,
  onCopy,
  onPaste,
  onFindReplace,
}: EditRibbonGroupProps): React.ReactElement => {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label="편집">
      <div className="flex flex-col items-center">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonButton
                {...props}
                onClick={onUndo}
                disabled={!canUndo}
                aria-label="실행 취소"
              >
                <Undo2 className="size-4" />
              </RibbonButton>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>실행 취소</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>Z</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonButton
                {...props}
                onClick={onRedo}
                disabled={!canRedo}
                aria-label="다시 실행"
              >
                <Redo2 className="size-4" />
              </RibbonButton>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>다시 실행</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>Shift</Kbd>
                <Kbd>Z</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
      </div>
      <RibbonStack>
        <RibbonRow>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <RibbonButton
                  {...props}
                  onClick={onCopy}
                  disabled={!canCopy}
                  aria-label="복사"
                  className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                >
                  <Copy className="size-3.5 shrink-0" />
                  <span>복사</span>
                </RibbonButton>
              )}
            />
            <TooltipContent>
              <div className="flex items-center gap-1.5">
                <span>선택 항목 복사 (프레임/텍스트)</span>
                <KbdGroup>
                  <Kbd>Ctrl</Kbd>
                  <Kbd>C</Kbd>
                </KbdGroup>
              </div>
            </TooltipContent>
          </Tooltip>
        </RibbonRow>
        <RibbonRow>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <RibbonButton
                  {...props}
                  onClick={onPaste}
                  aria-label="붙여넣기"
                  className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                >
                  <ClipboardPaste className="size-3.5 shrink-0" />
                  <span>붙여넣기</span>
                </RibbonButton>
              )}
            />
            <TooltipContent>
              <div className="flex items-center gap-1.5">
                <span>붙여넣기 (프레임은 클릭하여 배치)</span>
                <KbdGroup>
                  <Kbd>Ctrl</Kbd>
                  <Kbd>V</Kbd>
                </KbdGroup>
              </div>
            </TooltipContent>
          </Tooltip>
        </RibbonRow>
        {onFindReplace && (
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonButton
                    {...props}
                    onClick={onFindReplace}
                    aria-label="찾기/바꾸기"
                    className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                  >
                    <SearchIcon className="size-3.5 shrink-0" />
                    <span>찾기/바꾸기</span>
                  </RibbonButton>
                )}
              />
              <TooltipContent>
                <div className="flex items-center gap-1.5">
                  <span>찾기/바꾸기</span>
                  <KbdGroup>
                    <Kbd>Ctrl</Kbd>
                    <Kbd>F</Kbd>
                  </KbdGroup>
                </div>
              </TooltipContent>
            </Tooltip>
          </RibbonRow>
        )}
      </RibbonStack>
    </div>
  );
};

export const EditRibbonGroup = React.memo(EditRibbonGroupImpl);
