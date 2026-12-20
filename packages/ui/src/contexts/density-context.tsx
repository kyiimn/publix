'use client';

import * as React from 'react';

type UiDensity = 'default' | 'compact';

const DensityContext = React.createContext<UiDensity>('default');

type DensityProviderProps = {
  density: UiDensity;
  children: React.ReactNode;
};

/**
 * Provides the UI density scope (`default` for app/admin, `compact` for editor)
 * so both in-tree controls and portaled overlays (Dialog, Select, Popover, Menu)
 * resolve the matching spacing/height tokens without cross-contamination.
 */
function DensityProvider({ density, children }: DensityProviderProps): React.ReactElement {
  return (
    <DensityContext.Provider value={density}>
      {children}
    </DensityContext.Provider>
  );
}

/**
 * Returns the active UI density from the nearest {@link DensityProvider},
 * defaulting to `'default'` (comfortable app density, `h-8` / 32px).
 */
const useDensity = (override?: UiDensity): UiDensity => {
  const ctx = React.useContext(DensityContext);
  return override ?? ctx;
};

export { DensityProvider, useDensity };
export type { UiDensity, DensityProviderProps };
