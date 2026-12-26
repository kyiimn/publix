/**
 * Shared test helper for simulating mid-write disk failures in `node:fs/promises`.
 *
 * @module document-pdf/__test__/fs-write-fault
 */

import type { FileHandle } from 'node:fs/promises';

/** Mutable fault-injection state controlling after how many writes `handle.write` rejects. */
export type FsWriteFaultState = {
  failAfterWrites: number | null;
};

/**
 * Wraps `fs/promises.open` so write handles (`flags === 'w'`) reject after
 * `state.failAfterWrites` calls to `handle.write`.
 *
 * @param actualOpen - Original `open` function from `node:fs/promises`.
 * @param state - Shared fault-injection state.
 * @returns Replacement `open` function for use in `vi.mock('node:fs/promises', ...)`.
 * @throws This function does not throw synchronously; wrapped writes reject when armed.
 */
export const createFaultInjectingOpen = (
  actualOpen: typeof import('node:fs/promises').open,
  state: FsWriteFaultState,
): typeof import('node:fs/promises').open =>
  async (...args: Parameters<typeof actualOpen>): Promise<FileHandle> => {
    const handle = await actualOpen(...args);
    if (args[1] === 'w' && state.failAfterWrites !== null) {
      let writeCount = 0;
      const limit = state.failAfterWrites;
      const origWrite = handle.write.bind(handle);
      return new Proxy(handle, {
        get(target, prop, receiver) {
          if (prop === 'write') {
            return (...writeArgs: Parameters<FileHandle['write']>) => {
              writeCount++;
              if (writeCount > limit) {
                return Promise.reject(new Error('Simulated mid-write disk error'));
              }
              return origWrite(...writeArgs);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    }
    return handle;
  };
