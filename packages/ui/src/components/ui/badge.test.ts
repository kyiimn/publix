import { describe, expect, it } from 'vitest';

import { badgeVariants } from './badge';

describe('badgeVariants', () => {
  it('returns primary classes for the default variant', () => {
    expect(badgeVariants()).toContain('bg-primary');
    expect(badgeVariants()).toContain('text-primary-foreground');
  });

  it('returns secondary classes for the secondary variant', () => {
    expect(badgeVariants({ variant: 'secondary' })).toContain('bg-secondary');
    expect(badgeVariants({ variant: 'secondary' })).toContain('text-secondary-foreground');
  });

  it('returns success classes for the success variant', () => {
    expect(badgeVariants({ variant: 'success' })).toContain('text-success');
    expect(badgeVariants({ variant: 'success' })).toContain('border-success/30');
  });

  it('returns warning classes for the warning variant', () => {
    expect(badgeVariants({ variant: 'warning' })).toContain('text-warning');
  });

  it('returns info classes for the info variant', () => {
    expect(badgeVariants({ variant: 'info' })).toContain('text-info');
  });

  it('returns destructive classes for the destructive variant', () => {
    expect(badgeVariants({ variant: 'destructive' })).toContain('text-destructive');
  });

  it('returns outline classes for the outline variant', () => {
    expect(badgeVariants({ variant: 'outline' })).toContain('border-border');
  });
});
