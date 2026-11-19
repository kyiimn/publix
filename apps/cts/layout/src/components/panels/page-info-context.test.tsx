import * as React from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { PageInfoProvider, usePageInfo, type PageInfo } from './page-info-context';

describe('usePageInfo', () => {
  it('returns the pageInfo supplied by PageInfoProvider', () => {
    let captured: PageInfo | undefined;
    function Probe(): React.ReactElement {
      captured = usePageInfo();
      return <span />;
    }
    const sample: PageInfo = {
      mediaUid: 'm-1',
      pubDate: '20261119',
      page: 3,
      editionUid: 'e-1',
    };
    render(
      <PageInfoProvider value={sample}>
        <Probe />
      </PageInfoProvider>,
    );
    expect(captured).toEqual(sample);
  });

  it('returns undefined outside PageInfoProvider without throwing', () => {
    let captured: PageInfo | undefined = { mediaUid: 'preset' };
    function Probe(): React.ReactElement {
      captured = usePageInfo();
      return <span />;
    }
    render(<Probe />);
    expect(captured).toBeUndefined();
  });
});

