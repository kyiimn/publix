import * as React from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@publix/ui';
import type { WorkspaceCommand } from './workspace-menu';

const renderCommands = (
  commands: readonly WorkspaceCommand[],
  Item: typeof ContextMenuItem | typeof DropdownMenuItem,
  Separator: typeof ContextMenuSeparator | typeof DropdownMenuSeparator,
): React.ReactNode =>
  commands.map((command, index) => (
    <React.Fragment key={command.label}>
      {index > 0 && commands[index - 1]?.group !== command.group && <Separator />}
      <Item
        disabled={command.disabled === true}
        variant={command.destructive === true ? 'destructive' : 'default'}
        onClick={command.onSelect}
      >
        <command.icon />
        {command.label}
      </Item>
    </React.Fragment>
  ));

/** Renders commands as dropdown menu items, separated by group. */
export const CommandDropdownItems = ({
  commands,
}: {
  commands: readonly WorkspaceCommand[];
}): React.ReactElement => (
  <>{renderCommands(commands, DropdownMenuItem, DropdownMenuSeparator)}</>
);

/**
 * Wraps a list whose rows share one context menu.
 *
 * Rows report their commands through `children`'s callback; right-clicking
 * anywhere else falls back to `defaultCommands`, or shows no menu when there are none.
 *
 * @param props - Trigger class, fallback commands and the list render function.
 * @returns The list wrapped in a context menu.
 */
export const CommandContextMenu = ({
  className,
  defaultCommands,
  children,
}: {
  className: string;
  defaultCommands: readonly WorkspaceCommand[];
  children: (openCommands: (commands: WorkspaceCommand[]) => void) => React.ReactNode;
}): React.ReactElement => {
  const [commands, setCommands] = React.useState<readonly WorkspaceCommand[]>(defaultCommands);
  return (
    <ContextMenu>
      <ContextMenuTrigger
        className={className}
        // Capture runs before the row handlers, which then replace the fallback.
        onContextMenuCapture={() => setCommands(defaultCommands)}
      >
        {children(setCommands)}
      </ContextMenuTrigger>
      {commands.length > 0 && (
        <ContextMenuContent>
          {renderCommands(commands, ContextMenuItem, ContextMenuSeparator)}
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
};
