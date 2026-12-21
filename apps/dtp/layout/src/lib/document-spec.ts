import type { DocumentSpec, PageAddDefaults } from '@publix/layout-editor';

/** Default paper spec shown when creating a new document template from a spec. */
export const DEFAULT_DOCUMENT_SPEC_DEFAULTS: PageAddDefaults = {
  width: 210,
  height: 297,
  paddingTop: 10,
  paddingRight: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  bleedTop: 3,
  bleedRight: 3,
  bleedBottom: 3,
  bleedLeft: 3,
  columns: [190],
  gap: 5,
  paragraphStyle: {},
  textStyle: {},
};

/**
 * Builds an opaque `DocumentData` seed from a `DocumentSpec` dialog result.
 *
 * The server treats this object as opaque JSON bytes; page geometry, margins,
 * bleed, columns, and styles are all engine-owned fields.
 *
 * @param spec - Confirmed document specification from `DocumentSpecDialog`.
 * @returns A `DocumentData` record with one initial page matching the spec.
 * @throws This function does not throw.
 */
export const buildDocumentDataFromSpec = (
  spec: DocumentSpec,
): Record<string, unknown> => {
  const bleedDoc = {
    ...(spec.bleedTop > 0 && { bleedTop: spec.bleedTop }),
    ...(spec.bleedRight > 0 && { bleedRight: spec.bleedRight }),
    ...(spec.bleedBottom > 0 && { bleedBottom: spec.bleedBottom }),
    ...(spec.bleedLeft > 0 && { bleedLeft: spec.bleedLeft }),
  };
  const styleName = spec.styleName !== undefined ? { styleName: spec.styleName } : {};
  return {
    width: spec.width,
    height: spec.height,
    paddingTop: spec.paddingTop,
    paddingRight: spec.paddingRight,
    paddingBottom: spec.paddingBottom,
    paddingLeft: spec.paddingLeft,
    ...bleedDoc,
    columns: spec.columns,
    gap: spec.gap,
    spreadPages: spec.spreadPages,
    outputMode: spec.outputMode,
    paragraphStyle: spec.paragraphStyle,
    textStyle: spec.textStyle,
    ...styleName,
    pages: [
      {
        id: 'page-1',
        width: spec.width,
        height: spec.height,
        paddingTop: spec.paddingTop,
        paddingRight: spec.paddingRight,
        paddingBottom: spec.paddingBottom,
        paddingLeft: spec.paddingLeft,
        ...bleedDoc,
        columns: spec.columns,
        gap: spec.gap,
        paragraphStyle: spec.paragraphStyle,
        textStyle: spec.textStyle,
        ...styleName,
        children: [],
      },
    ],
  };
};
