import { describe, expect, it } from 'vitest';
import type { InkManagerConfig } from '@publix/core';
import { mergeInkManagers } from './merge-ink-manager.js';

describe('mergeInkManagers', () => {
  it('ignores explicit undefined scalars and per-ink fields during merge', () => {
    const override = {
      allSpotsToProcess: undefined,
      inks: {
        SpotA: { aliasTo: undefined, solidity: 0.7 },
      },
    } as unknown as InkManagerConfig;
    const merged = mergeInkManagers(
      { allSpotsToProcess: true, inks: { SpotA: { aliasTo: 'SpotB', solidity: 0.9 } } },
      override,
    );
    expect(merged).toEqual({
      allSpotsToProcess: true,
      inks: { SpotA: { aliasTo: 'SpotB', solidity: 0.7 } },
    });
  });

  it('normalizes undefined entries and fields when only one side is provided', () => {
    const onlyOverride = mergeInkManagers(undefined, {
      inks: {
        SpotA: undefined as unknown as NonNullable<InkManagerConfig['inks']>[string],
        SpotB: { solidity: 0.5, aliasTo: undefined } as unknown as NonNullable<InkManagerConfig['inks']>[string],
      },
    });
    expect(onlyOverride).toEqual({ inks: { SpotB: { solidity: 0.5 } } });

    const onlyBase = mergeInkManagers({
      allSpotsToProcess: true,
      inks: {
        SpotA: { aliasTo: undefined, solidity: 0.8 } as unknown as NonNullable<InkManagerConfig['inks']>[string],
      },
    }, undefined);
    expect(onlyBase).toEqual({
      allSpotsToProcess: true,
      inks: { SpotA: { solidity: 0.8 } },
    });
  });

  it('omits ink entries that become empty after stripping undefined fields', () => {
    const merged = mergeInkManagers(
      {
        inks: {
          SpotA: { solidity: undefined } as unknown as NonNullable<InkManagerConfig['inks']>[string],
        },
      },
      undefined,
    );
    expect(merged).toEqual({});
    expect(Object.prototype.hasOwnProperty.call(merged ?? {}, 'inks')).toBe(false);
  });

  it('keeps base ink fields when override entry becomes empty after normalization', () => {
    const merged = mergeInkManagers(
      { inks: { SpotA: { solidity: 0.9 } } },
      {
        inks: {
          SpotA: { solidity: undefined } as unknown as NonNullable<InkManagerConfig['inks']>[string],
        },
      },
    );
    expect(merged).toEqual({ inks: { SpotA: { solidity: 0.9 } } });
  });
});
