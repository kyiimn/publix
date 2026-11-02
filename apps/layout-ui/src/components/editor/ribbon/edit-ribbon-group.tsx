import * as React from 'react';
import {
  RibbonButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Kbd,
  KbdGroup,
} from '@publix/ui';
import { Undo2, Redo2 } from 'lucide-react';

type EditRibbonGroupProps = {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
};

const EditRibbonGroupImpl = ({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: EditRibbonGroupProps): React.ReactElement => {
  return (
    <div className="flex flex-col items-center" role="group" aria-label="편집">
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
  );
};

export const EditRibbonGroup = React.memo(EditRibbonGroupImpl);
