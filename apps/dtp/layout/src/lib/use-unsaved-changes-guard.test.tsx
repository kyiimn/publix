// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUnsavedChangesGuard } from '@publix/ui';

type BlockerOptions = {
  shouldBlockFn: () => boolean;
  enableBeforeUnload?: boolean | (() => boolean);
  withResolver?: boolean;
};

const mockReset = vi.fn();
const mockProceed = vi.fn();
let capturedOptions: BlockerOptions | null = null;
let mockStatus: 'idle' | 'blocked' = 'idle';

vi.mock('@tanstack/react-router', () => ({
  useBlocker: (options: BlockerOptions) => {
    capturedOptions = options;
    return {
      status: mockStatus,
      reset: mockReset,
      proceed: mockProceed,
    };
  },
}));

const Harness = ({
  isDirty,
  isClosingRef,
}: {
  isDirty: boolean;
  isClosingRef?: React.RefObject<boolean>;
}): React.ReactElement | null => {
  const dialog = useUnsavedChangesGuard({
    isDirty,
    ...(isClosingRef !== undefined && { isClosingRef }),
  });
  return dialog;
};

beforeEach(() => {
  capturedOptions = null;
  mockStatus = 'idle';
  mockReset.mockReset();
  mockProceed.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('useUnsavedChangesGuard', () => {
  it('blocks both navigation and beforeunload when dirty', () => {
    render(<Harness isDirty={true} />);
    expect(capturedOptions?.shouldBlockFn()).toBe(true);
    expect(
      typeof capturedOptions?.enableBeforeUnload === 'function'
        ? capturedOptions.enableBeforeUnload()
        : capturedOptions?.enableBeforeUnload,
    ).toBe(true);
  });

  it('bypasses both navigation and beforeunload when isClosingRef is true', () => {
    const isClosingRef = { current: true };
    render(<Harness isDirty={true} isClosingRef={isClosingRef} />);
    expect(capturedOptions?.shouldBlockFn()).toBe(false);
    expect(
      typeof capturedOptions?.enableBeforeUnload === 'function'
        ? capturedOptions.enableBeforeUnload()
        : capturedOptions?.enableBeforeUnload,
    ).toBe(false);
  });

  it('calls reset once on cancel button without calling proceed', () => {
    mockStatus = 'blocked';
    render(<Harness isDirty={true} />);
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(mockReset).toHaveBeenCalledTimes(1);
    expect(mockProceed).not.toHaveBeenCalled();
  });

  it('calls proceed once on confirm button without calling reset', () => {
    mockStatus = 'blocked';
    render(<Harness isDirty={true} />);
    fireEvent.click(screen.getByRole('button', { name: '이동' }));
    expect(mockProceed).toHaveBeenCalledTimes(1);
    expect(mockReset).not.toHaveBeenCalled();
  });

  it('calls reset when dismissed with Escape key', () => {
    mockStatus = 'blocked';
    render(<Harness isDirty={true} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(mockReset).toHaveBeenCalledTimes(1);
  });
});
