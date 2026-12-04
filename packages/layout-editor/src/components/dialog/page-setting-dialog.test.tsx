// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UnitProvider } from '../../contexts/unit-context';
import { DocumentResourcesProvider } from '../../contexts';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { DEFAULT_PARAGRAPH_STYLE_SETTING, DEFAULT_TEXT_STYLE_SETTING } from '../text-style/text-style';
import { PageSettingDialog } from './page-setting-dialog';

afterEach(() => {
  cleanup();
});

describe('PageSettingDialog', () => {
  it('텍스트 스타일 탭에서 카테고리 에디터와 styleName을 함께 확정한다', () => {
    const onConfirm = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <DocumentResourcesProvider
          value={{
            hasDocumentContext: true,
            colorOptions: [],
            colors: {},
            styles: [{ name: '본문', textStyle: { fontSize: 4 }, paragraphStyle: {} }],
            lists: [],
          }}
        >
          <UnitProvider companyUid="test-company">
            <PageSettingDialog
            open={true}
            onOpenChange={vi.fn()}
            columnSetting={{ columnCount: 2, columnWidths: [90, 90], gap: 5 }}
            textStyle={{ ...DEFAULT_TEXT_STYLE_SETTING, fontSize: 4 }}
            paragraphStyle={{ ...DEFAULT_PARAGRAPH_STYLE_SETTING, listStyle: { type: 'bullet', level: 0 } }}
            styleName="본문"
            onConfirm={onConfirm}
            pageWidth={210}
            pageHeight={297}
            paddingTop={10}
            paddingBottom={10}
            paddingLeft={10}
            paddingRight={10}
            />
          </UnitProvider>
        </DocumentResourcesProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByRole('tab', { name: '문자·단락 서식' }));
    expect(screen.getByText('본문+')).toBeTruthy();
    expect(screen.getByTestId('style-category-list')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const [, , paraArg, styleNameArg] = onConfirm.mock.calls[0]!;
    expect(paraArg.listStyle).toEqual({ type: 'bullet', level: 0 });
    expect(styleNameArg).toBe('본문');
  });

  it('styleName 지정 시 빈 textStyle이면 명명 스타일 해석값을 표시하고 기본값 25키로 덮어쓰지 않는다', () => {
    const onConfirm = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <DocumentResourcesProvider
          value={{
            hasDocumentContext: true,
            colorOptions: [],
            colors: {},
            styles: [{ name: '제목', textStyle: { fontSize: 10 }, paragraphStyle: {} }],
            lists: [],
          }}
        >
          <UnitProvider companyUid="test-company">
            <PageSettingDialog
              open={true}
              onOpenChange={vi.fn()}
              columnSetting={{ columnCount: 1, columnWidths: [190], gap: 0 }}
              textStyle={{} as typeof DEFAULT_TEXT_STYLE_SETTING}
              paragraphStyle={{} as typeof DEFAULT_PARAGRAPH_STYLE_SETTING}
              styleName="제목"
              onConfirm={onConfirm}
              pageWidth={210}
              pageHeight={297}
              paddingTop={10}
              paddingBottom={10}
              paddingLeft={10}
              paddingRight={10}
            />
          </UnitProvider>
        </DocumentResourcesProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByRole('tab', { name: '문자·단락 서식' }));
    expect(screen.getByTestId('page-setting-text-preview')).toBeTruthy();
    expect(screen.getByTestId('page-setting-text-preview').textContent).toContain('미리보기');
    const fontSizeInput = screen.getByLabelText('크기') as HTMLInputElement;
    // UnitProvider 기본 단위(mm) 기준 10mm — DEFAULT_TEXT_STYLE_SETTING(4mm)에 의해 가려지지 않아야 한다.
    expect(fontSizeInput.value).toBe('10');

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    const [, textArg, paraArg, styleNameArg] = onConfirm.mock.calls[0]!;
    expect(styleNameArg).toBe('제목');
    expect(textArg).toEqual({});
    expect(paraArg).toEqual({});
  });
});
