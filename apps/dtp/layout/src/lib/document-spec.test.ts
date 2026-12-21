import { describe, expect, it } from 'vitest';
import type { DocumentSpec } from '@publix/layout-editor';
import {
  DEFAULT_DOCUMENT_SPEC_DEFAULTS,
  buildDocumentDataFromSpec,
} from './document-spec';

const makeSpec = (overrides: Partial<DocumentSpec> = {}): DocumentSpec => ({
  width: 152,
  height: 225,
  paddingTop: 12,
  paddingRight: 14,
  paddingBottom: 16,
  paddingLeft: 18,
  bleedTop: 3,
  bleedRight: 3,
  bleedBottom: 3,
  bleedLeft: 3,
  columns: [94, 26],
  gap: 4,
  spreadPages: 2,
  outputMode: 'spreads',
  paragraphStyle: { textAlign: 'justify' },
  textStyle: { fontSize: 4 },
  ...overrides,
});

describe('document spec seed conversion', () => {
  it('provides A4 defaults with margins and 3mm bleed', () => {
    expect(DEFAULT_DOCUMENT_SPEC_DEFAULTS).toMatchObject({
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
    });
  });

  it('maps a DocumentSpec into a DocumentData seed with one matching page', () => {
    const data = buildDocumentDataFromSpec(makeSpec());
    expect(data).toMatchObject({
      width: 152,
      height: 225,
      paddingTop: 12,
      paddingRight: 14,
      paddingBottom: 16,
      paddingLeft: 18,
      bleedTop: 3,
      bleedRight: 3,
      bleedBottom: 3,
      bleedLeft: 3,
      columns: [94, 26],
      gap: 4,
      spreadPages: 2,
      outputMode: 'spreads',
      paragraphStyle: { textAlign: 'justify' },
      textStyle: { fontSize: 4 },
    });
    expect(data.pages).toEqual([
      {
        id: 'page-1',
        width: 152,
        height: 225,
        paddingTop: 12,
        paddingRight: 14,
        paddingBottom: 16,
        paddingLeft: 18,
        bleedTop: 3,
        bleedRight: 3,
        bleedBottom: 3,
        bleedLeft: 3,
        columns: [94, 26],
        gap: 4,
        paragraphStyle: { textAlign: 'justify' },
        textStyle: { fontSize: 4 },
        children: [],
      },
    ]);
  });

  it('omits zero bleed fields and includes styleName when set', () => {
    const data = buildDocumentDataFromSpec(
      makeSpec({
        bleedTop: 0,
        bleedRight: 0,
        bleedBottom: 0,
        bleedLeft: 0,
        styleName: '본문',
      }),
    );
    expect(data).not.toHaveProperty('bleedTop');
    expect(data.styleName).toBe('본문');
    const page = (data.pages as Array<Record<string, unknown>>)[0]!;
    expect(page).not.toHaveProperty('bleedTop');
    expect(page.styleName).toBe('본문');
  });
});
