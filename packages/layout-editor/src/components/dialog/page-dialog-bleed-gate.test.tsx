import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { FeaturesProvider } from '../features/features-context';
import {
  DEFAULT_FEATURES,
  NEWSPAPER_PROFILE,
  resolveFeatures,
} from '../features/features';

// 면 설정 다이얼로그의 컬럼 프리뷰가 `<LayoutDocument>` 커스텀 엘리먼트를 렌더하는데,
// jsdom은 `measurePpm`(100mm div 실측)을 지원하지 않아 connectedCallback에서 throw한다.
// S13/S14는 bleed 입력 섹션의 조건부 렌더링만 검증하므로 프리뷰를 스텁으로 대체한다.
vi.mock('layout-element/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('layout-element/react')>();
  return {
    ...actual,
    LayoutDocument: (): React.ReactElement => React.createElement('div', { 'data-layout-document-preview': '' }),
  };
});

import { PageAddForm, type PageAddFormValues } from './page-add-form';
import { PageSettingDialog } from './page-setting-dialog';
import { DEFAULT_TEXT_STYLE_SETTING, DEFAULT_PARAGRAPH_STYLE_SETTING } from '../text-style/text-style';

/**
 * bleed 편집 섹션의 피처 게이트 (S14) — `features.bleed === false`면 조건부
 * 렌더링으로 입력 섹션이 비노출된다 (§4.6.3). `NEWSPAPER_PROFILE`(CTS)에서
 * 숨겨지고, 기본 프로파일(개발 중 CTS 포함)에서는 노출된다.
 */

const formValue: PageAddFormValues = {
  pageNumber: '',
  width: 100,
  height: 200,
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  bleedTop: 3,
  bleedRight: 0,
  bleedBottom: 0,
  bleedLeft: 0,
  gap: 0,
  columnCount: 1,
  columnWidths: [100],
};

const renderAddForm = (features: ReturnType<typeof resolveFeatures>): HTMLElement => {
  const { container } = render(
    <FeaturesProvider features={features}>
      <PageAddForm
        value={formValue}
        onChange={(): void => undefined}
        preset="custom"
        onPresetChange={(): void => undefined}
        editableWidth={100}
        onColumnCountChange={(): void => undefined}
        onGapChange={(): void => undefined}
        onColumnWidthChange={(): void => undefined}
        textStyle={{}}
        paragraphStyle={{}}
        onTextStyleChange={(): void => undefined}
        onParagraphStyleChange={(): void => undefined}
        fontOptions={[]}
        colorOptions={[]}
        pageNumberError={null}
      />
    </FeaturesProvider>,
  );
  return container;
};

const renderSettingDialog = (features: ReturnType<typeof resolveFeatures>): HTMLElement => {
  const { container } = render(
    <FeaturesProvider features={features}>
      <PageSettingDialog
        open
        onOpenChange={(): void => undefined}
        columnSetting={{ columnCount: 1, columnWidths: [100], gap: 0 }}
        textStyle={DEFAULT_TEXT_STYLE_SETTING}
        paragraphStyle={DEFAULT_PARAGRAPH_STYLE_SETTING}
        onConfirm={vi.fn()}
        pageWidth={100}
        pageHeight={200}
        paddingTop={0}
        paddingBottom={0}
        paddingLeft={0}
        paddingRight={0}
        bleedTop={3}
        bleedRight={0}
        bleedBottom={0}
        bleedLeft={0}
      />
    </FeaturesProvider>,
  );
  return container;
};

afterEach(cleanup);

describe('bleed 편집 섹션 피처 게이트 (S13/S14)', () => {
  it('기본 프로파일에서 페이지 추가 bleed 섹션이 노출된다', () => {
    const container = renderAddForm(resolveFeatures());
    expect(container.querySelector('#page-add-bleed-top')).not.toBeNull();
    expect(container.querySelector('#page-add-bleed-left')).not.toBeNull();
  });

  it('NEWSPAPER_PROFILE에서 페이지 추가 bleed 섹션이 비노출된다', () => {
    const container = renderAddForm(resolveFeatures(NEWSPAPER_PROFILE));
    expect(container.querySelector('#page-add-bleed-top')).toBeNull();
    expect(container.querySelector('#page-add-bleed-left')).toBeNull();
  });

  it('기본 프로파일에서 면 설정 bleed 섹션이 노출된다', () => {
    renderSettingDialog(resolveFeatures());
    // DialogContent는 portal(document.body)로 렌더되므로 document에서 조회한다.
    expect(document.querySelector('#page-setting-bleed-top')).not.toBeNull();
    expect(document.querySelector('#page-setting-bleed-left')).not.toBeNull();
  });

  it('NEWSPAPER_PROFILE에서 면 설정 bleed 섹션이 비노출된다', () => {
    renderSettingDialog(resolveFeatures(NEWSPAPER_PROFILE));
    expect(document.querySelector('#page-setting-bleed-top')).toBeNull();
    expect(document.querySelector('#page-setting-bleed-left')).toBeNull();
  });

  it('DEFAULT_FEATURES.bleed는 true다 (개발 중 CTS 포함 노출 보장)', () => {
    expect(DEFAULT_FEATURES.bleed).toBe(true);
    expect(NEWSPAPER_PROFILE.bleed).toBe(false);
  });
});
