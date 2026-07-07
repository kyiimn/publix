import * as stylex from '@stylexjs/stylex';

/**
 * Shared StyleX style tokens for the system-ui app.
 * Use via `xstyle` prop on Astryx components or `stylex.props()` on native elements.
 */
export const styles = stylex.create({
  sidebarHeader: {
    paddingInline: 4,
    paddingBlock: 4,
  },
  contentPadding: {
    padding: 4,
  },
});