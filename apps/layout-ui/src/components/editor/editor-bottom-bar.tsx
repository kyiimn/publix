import * as React from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

type EditorBottomBarProps = {
  aiFitMode?: 'auto' | 'manual';
  onAiFitModeChange?: (mode: 'auto' | 'manual') => void;
};

const EditorBottomBarImpl = ({
  aiFitMode,
  onAiFitModeChange,
}: EditorBottomBarProps): React.ReactElement => {
  return (
    <div className="flex items-center gap-1 border-t bg-card px-3 py-1">
      {aiFitMode && onAiFitModeChange && (
        <Tooltip>
          <Tabs
            value={aiFitMode}
            onValueChange={(value): void => {
              if (value === 'auto' || value === 'manual') onAiFitModeChange(value);
            }}
            className="flex-row gap-0"
          >
            <TooltipTrigger
              render={
                <TabsList className="h-7" aria-label="AI 자동 맞춤">
                  <TabsTrigger value="manual" className="px-2 text-xs">수동 맞춤</TabsTrigger>
                  <TabsTrigger value="auto" className="px-2 text-xs">자동 맞춤</TabsTrigger>
                </TabsList>
              }
            />
          </Tabs>
          <TooltipContent>AI 글자수 맞춤 (수동: 직접 실행 / 자동: 오버플로우 시 자동 압축)</TooltipContent>
        </Tooltip>
      )}
      <div className="flex-1" />
    </div>
  );
};

export const EditorBottomBar = React.memo(EditorBottomBarImpl);