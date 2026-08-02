import * as React from 'react';

/**
 * Auto-refresh polling interval in milliseconds.
 *
 * Used by print-control list pages (sender, monitor) to refresh their
 * data periodically while the page is visible.
 */
export const AUTO_REFRESH_INTERVAL_MS = 10_000;

/**
 * Polls a callback at {@link AUTO_REFRESH_INTERVAL_MS} intervals while the
 * document is visible. When the tab is hidden (backgrounded) or the
 * component unmounts, the interval is cleared automatically.
 *
 * The callback is also invoked immediately on visibility regain so the
 * user does not see stale data after returning to the tab.
 *
 * @param callback - Async function to invoke on each tick. Errors are
 * swallowed so a single failed fetch does not stop the poll loop.
 *
 * @example
 * ```tsx
 * const refreshData = React.useCallback(async () => { ... }, [deps]);
 * useAutoRefresh(refreshData);
 * ```
 */
export const useAutoRefresh = (callback: () => Promise<void>): void => {
  const savedCallback = React.useRef(callback);

  React.useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  React.useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | undefined;

    const tick = (): void => {
      if (document.visibilityState !== 'visible') return;
      void savedCallback.current().catch(() => {
        // Swallow — the callback already sets its own error state.
      });
    };

    const handleVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') {
        tick();
        intervalId = setInterval(tick, AUTO_REFRESH_INTERVAL_MS);
      } else if (intervalId !== undefined) {
        clearInterval(intervalId);
        intervalId = undefined;
      }
    };

    if (document.visibilityState === 'visible') {
      intervalId = setInterval(tick, AUTO_REFRESH_INTERVAL_MS);
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (intervalId !== undefined) clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);
};