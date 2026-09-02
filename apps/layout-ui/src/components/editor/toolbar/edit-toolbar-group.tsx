import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Undo2, Redo2 } from 'lucide-react';

type EditToolbarGroupProps = {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
};

const EditToolbarGroupImpl = ({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: EditToolbarGroupProps): React.ReactElement => {
  return (
    <div className="flex flex-nowrap  items-center" role="group" aria-label="편집">
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onUndo}
              disabled={!canUndo}
              className="size-7"
              aria-label="실행 취소"
            >
              <Undo2 className="size-4" />
            </Button>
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
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onRedo}
              disabled={!canRedo}
              className="size-7"
              aria-label="다시 실행"
            >
              <Redo2 className="size-4" />
            </Button>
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

export const EditToolbarGroup = React.memo(EditToolbarGroupImpl);