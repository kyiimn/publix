import * as React from 'react';
import { createLogger } from '@paper-gen/core';

const logger = createLogger('SetupTourSpotlight');

export type SpotlightProps = {
  readonly targetSelector: string | null;
  readonly blockSidebar: boolean;
};

type Rect = {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
};

const OVERLAY_Z_INDEX = 9999;
const BLOCK_Z_INDEX = 9998;
const SIDEBAR_BLOCK_LEFT = 0;
const SIDEBAR_BLOCK_WIDTH = 256;

const getElementRect = (selector: string): Rect | null => {
  const element = document.querySelector(selector);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  };
};

export const Spotlight = ({ targetSelector, blockSidebar }: SpotlightProps): React.ReactElement => {
  const [rect, setRect] = React.useState<Rect | null>(null);

  const recompute = React.useCallback((): void => {
    if (!targetSelector) {
      setRect(null);
      return;
    }
    const next = getElementRect(targetSelector);
    setRect((prev) => {
      if (!next) return next;
      if (
        prev &&
        prev.top === next.top &&
        prev.left === next.left &&
        prev.width === next.width &&
        prev.height === next.height
      ) {
        return prev;
      }
      return next;
    });
  }, [targetSelector]);

  React.useEffect(() => {
    recompute();
    const handleResize = (): void => recompute();
    const handleScroll = (): void => recompute();
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, true);

    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    if (targetSelector && !getElementRect(targetSelector)) {
      const retry = (): void => {
        if (getElementRect(targetSelector)) {
          recompute();
          return;
        }
        retryTimer = setTimeout(retry, 200);
      };
      retryTimer = setTimeout(retry, 200);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [recompute, targetSelector]);

  React.useEffect(() => {
    if (!targetSelector) return;
    const element = document.querySelector(targetSelector);
    if (!element) return;
    let resizeObserver: ResizeObserver | null = null;
    try {
      resizeObserver = new ResizeObserver(() => recompute());
      resizeObserver.observe(element);
    } catch (err) {
      logger.warn('ResizeObserver not available', { error: err instanceof Error ? err.message : String(err) });
    }
    return () => {
      resizeObserver?.disconnect();
    };
  }, [targetSelector, recompute]);

  if (!targetSelector) {
    return blockSidebar ? (
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: SIDEBAR_BLOCK_LEFT,
          width: SIDEBAR_BLOCK_WIDTH,
          height: '100vh',
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          zIndex: BLOCK_Z_INDEX,
          pointerEvents: 'auto',
        }}
      />
    ) : (
      <></>
    );
  }

  if (!rect) {
    return blockSidebar ? (
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: SIDEBAR_BLOCK_LEFT,
          width: SIDEBAR_BLOCK_WIDTH,
          height: '100vh',
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          zIndex: BLOCK_Z_INDEX,
          pointerEvents: 'auto',
        }}
      />
    ) : (
      <></>
    );
  }

  return (
    <>
      <div
        style={{
          position: 'fixed',
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
          boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.5)',
          borderRadius: 4,
          zIndex: OVERLAY_Z_INDEX,
          pointerEvents: 'none',
        }}
      />
      {blockSidebar && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: SIDEBAR_BLOCK_LEFT,
            width: SIDEBAR_BLOCK_WIDTH,
            height: '100vh',
            backgroundColor: 'rgba(0, 0, 0, 0.5)',
            zIndex: BLOCK_Z_INDEX,
            pointerEvents: 'auto',
          }}
        />
      )}
    </>
  );
};
