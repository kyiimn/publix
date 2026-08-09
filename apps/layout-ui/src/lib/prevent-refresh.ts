import { createLogger } from '@paper-gen/core';

const logger = createLogger('PreventRefresh');

const KEY_F5 = 'F5';

const handleRefreshKeydown = (event: KeyboardEvent): void => {
  if (event.key === KEY_F5) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    logger.debug('F5 refresh blocked');
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'r') {
    if (event.defaultPrevented) return;
    event.preventDefault();
    logger.debug('Ctrl/Cmd+Shift+R hard reload blocked');
  }
};

/**
 * Register a global keydown listener that blocks F5 and Ctrl/Cmd+Shift+R
 * browser refresh to prevent losing unsaved editor state.
 *
 * @example
 * import { preventRefresh } from '@/lib/prevent-refresh';
 * preventRefresh();
 */
export const preventRefresh = (): void => {
  window.addEventListener('keydown', handleRefreshKeydown, { capture: false });
  logger.debug('refresh prevention enabled');
};