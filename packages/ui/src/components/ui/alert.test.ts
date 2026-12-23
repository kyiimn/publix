import { describe, expect, it } from 'vitest';

import { alertVariants } from './alert';

describe('alertVariants', () => {
  it('returns info classes for the default variant', () => {
    expect(alertVariants()).toContain('text-info');
    expect(alertVariants()).toContain('border-info/50');
  });

  it('returns success classes for the success variant', () => {
    expect(alertVariants({ variant: 'success' })).toContain('text-success');
    expect(alertVariants({ variant: 'success' })).toContain('border-success/50');
  });

  it('returns warning classes for the warning variant', () => {
    expect(alertVariants({ variant: 'warning' })).toContain('text-warning');
    expect(alertVariants({ variant: 'warning' })).toContain('border-warning/50');
  });

  it('returns destructive classes for the destructive variant', () => {
    expect(alertVariants({ variant: 'destructive' })).toContain('text-destructive');
    expect(alertVariants({ variant: 'destructive' })).toContain('border-destructive/50');
  });
});
