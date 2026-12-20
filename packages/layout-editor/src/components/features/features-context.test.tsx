import * as React from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { FeaturesProvider, useEditorFeatures } from '../features/features-context';
import { resolveFeatures, type LayoutEditorFeatures } from '../features/features';

describe('useEditorFeatures', () => {
  it('returns the merged features from the provider', (): void => {
    let features: Required<LayoutEditorFeatures> | undefined;
    function Probe(): React.ReactElement {
      features = useEditorFeatures();
      return <span />;
    }
    render(
      <FeaturesProvider features={resolveFeatures({ pages: false, dataMerge: true })}>
        <Probe />
      </FeaturesProvider>,
    );
    expect(features).toEqual({ pages: false, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: true, book: false });
  });

  it('returns defaults outside a provider without throwing', (): void => {
    let features: Required<LayoutEditorFeatures> | undefined;
    function Probe(): React.ReactElement {
      features = useEditorFeatures();
      return <span />;
    }
    render(<Probe />);
    expect(features).toEqual({ pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: false, book: false });
  });
});
