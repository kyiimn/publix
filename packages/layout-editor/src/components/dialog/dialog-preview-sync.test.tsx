/**
 * 문서규격 다이얼로그·페이지설정 다이얼로그의 미리보기 실시간 반영 회귀 테스트.
 *
 * `LayoutDocument`를 목(mock)으로 대체하지 않고 실제 `x-layout-document`를 마운트하여,
 * 폼 값 변경 시 기존 `<x-layout-page>`가 누적·클리핑되지 않고 단일 페이지로
 * 제자리 갱신되는지 검증한다.
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ColorRegistry, FontLoader, type LayoutDocumentElement, type LayoutPageElement } from 'layout-element/react';
import { UnitProvider } from '../../contexts/unit-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { DEFAULT_COLUMN_SETTING } from '../frame/column-setting';
import { DEFAULT_PARAGRAPH_STYLE_SETTING, DEFAULT_TEXT_STYLE_SETTING } from '../text-style/text-style';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { DocumentSpecDialog } from './document-spec-dialog';
import { MasterPageDialog } from './master-page-dialog';
import { PageAddDialog } from './page-add-dialog';
import type { PageAddDefaults } from './page-add-spec';
import { PageSettingDialog } from './page-setting-dialog';

vi.mock('layout-element/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('layout-element/react')>();
  return {
    ...actual,
    LayoutProvider: ({ children }: { children?: React.ReactNode }): React.ReactElement => (
      React.createElement(React.Fragment, null, children)
    ),
    useLayoutContext: () => ({
      ready: true,
      error: null,
      colorRegistry: actual.ColorRegistry.getInstance(),
      fontLoader: actual.FontLoader.getInstance(),
    }),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const stubResourceInit = (): void => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 378,
    bottom: 378,
    width: 378,
    height: 378,
    toJSON: () => ({}),
  } as DOMRect);
  vi.spyOn(ColorRegistry.getInstance(), 'init').mockResolvedValue([]);
  vi.spyOn(ColorRegistry.getInstance(), 'getCSSColor').mockReturnValue('rgb(0, 0, 0)');
  vi.spyOn(FontLoader.getInstance(), 'init').mockResolvedValue([]);
  vi.spyOn(FontLoader.getInstance(), 'getFontFamily').mockReturnValue('Pretendard');
  vi.spyOn(EditorResourceRegistry, 'loadFonts').mockResolvedValue([{ name: 'Pretendard' }]);
  vi.spyOn(EditorResourceRegistry, 'loadColors').mockResolvedValue([
    { name: '검정', cyan: 0, magenta: 0, yellow: 0, black: 100 },
  ]);
};

const baseDefaults: PageAddDefaults = {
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
  paragraphStyle: { ...DEFAULT_PARAGRAPH_STYLE_SETTING },
  textStyle: { ...DEFAULT_TEXT_STYLE_SETTING },
};

describe('DocumentSpecDialog 미리보기 동기화', () => {
  it('폭·여백 변경 시 x-layout-document의 단일 x-layout-page가 제자리 갱신된다', async () => {
    stubResourceInit();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <DocumentSpecDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            spreadPages={1}
            outputMode="pages"
            onSubmit={vi.fn()}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    const preview = screen.getByTestId('page-dialog-preview');
    const docEl = preview.querySelector('x-layout-document') as LayoutDocumentElement | null;
    expect(docEl).not.toBeNull();

    await waitFor(() => {
      expect(docEl?.querySelectorAll('x-layout-page').length).toBe(1);
    });

    const widthInput = screen.getByLabelText('폭');
    fireEvent.change(widthInput, { target: { value: '250' } });
    fireEvent.blur(widthInput);

    const paddingLeftInput = screen.getByLabelText('좌측 여백');
    fireEvent.change(paddingLeftInput, { target: { value: '22' } });
    fireEvent.blur(paddingLeftInput);

    await waitFor(() => {
      const pages = docEl?.querySelectorAll('x-layout-page');
      expect(pages?.length).toBe(1);
      const pageEl = pages?.[0] as LayoutPageElement | undefined;
      expect(pageEl?.data.width).toBe(250);
      expect(pageEl?.data.paddingLeft).toBe(22);
    });
  });

  it('단 수 변경 시 x-layout-document의 단일 x-layout-page 단 구성이 제자리 갱신된다', async () => {
    stubResourceInit();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <DocumentSpecDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            spreadPages={1}
            outputMode="pages"
            onSubmit={vi.fn()}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    const docEl = screen.getByTestId('page-dialog-preview').querySelector('x-layout-document') as LayoutDocumentElement;
    await waitFor(() => {
      expect(docEl.querySelectorAll('x-layout-page').length).toBe(1);
    });

    fireEvent.click(screen.getByRole('tab', { name: '단 설정' }));
    const colCountInput = screen.getByLabelText('단 수');
    fireEvent.change(colCountInput, { target: { value: '3' } });
    fireEvent.blur(colCountInput);

    await waitFor(() => {
      const pages = docEl.querySelectorAll('x-layout-page');
      expect(pages.length).toBe(1);
      const pageEl = pages[0] as LayoutPageElement;
      expect(Array.isArray(pageEl.data.columns) ? pageEl.data.columns.length : 0).toBe(3);
    });
  });

  it('폰트가 하나도 없으면 미리보기가 FontLoader.getFontFamily를 호출하지 않는다', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 378,
      bottom: 378,
      width: 378,
      height: 378,
      toJSON: () => ({}),
    } as DOMRect);
    vi.spyOn(ColorRegistry.getInstance(), 'init').mockResolvedValue([]);
    vi.spyOn(ColorRegistry.getInstance(), 'getCSSColor').mockReturnValue('rgb(0, 0, 0)');
    vi.spyOn(FontLoader.getInstance(), 'init').mockResolvedValue([]);
    const getFontFamily = vi
      .spyOn(FontLoader.getInstance(), 'getFontFamily')
      .mockImplementation(() => {
        throw new TypeError("Cannot read properties of undefined (reading 'fontFace')");
      });
    vi.spyOn(EditorResourceRegistry, 'loadFonts').mockResolvedValue([]);
    vi.spyOn(EditorResourceRegistry, 'loadColors').mockResolvedValue([]);

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <DocumentSpecDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            spreadPages={1}
            outputMode="pages"
            onSubmit={vi.fn()}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    const docEl = screen.getByTestId('page-dialog-preview').querySelector('x-layout-document');
    expect(docEl).not.toBeNull();
    await waitFor(() => {
      expect(docEl?.querySelectorAll('x-layout-page').length).toBe(1);
    });
    expect(getFontFamily).not.toHaveBeenCalled();
  });

  it('펼침=2면 설정 시에도 미리보기는 spreadPages=1로 고정되고 확인 시 폼 값을 제출한다', async () => {
    stubResourceInit();
    const onSubmit = vi.fn();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <DocumentSpecDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            spreadPages={2}
            outputMode="pages"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    const docEl = screen.getByTestId('page-dialog-preview').querySelector('x-layout-document') as LayoutDocumentElement;
    await waitFor(() => {
      expect(docEl.querySelectorAll('x-layout-page').length).toBe(1);
      expect(docEl.data.spreadPages).toBe(1);
    });

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        spreadPages: 2,
      }),
    );
  });
});

describe('PageSettingDialog 미리보기 동기화', () => {
  it('단 수 변경 시 미리보기 x-layout-document의 단일 x-layout-page가 제자리 갱신된다', async () => {
    stubResourceInit();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageSettingDialog
            open={true}
            onOpenChange={vi.fn()}
            columnSetting={{ ...DEFAULT_COLUMN_SETTING, columnCount: 1, columnWidths: [190], gap: 5 }}
            textStyle={{ ...DEFAULT_TEXT_STYLE_SETTING }}
            paragraphStyle={{ ...DEFAULT_PARAGRAPH_STYLE_SETTING }}
            onConfirm={vi.fn()}
            pageWidth={210}
            pageHeight={297}
            paddingTop={10}
            paddingBottom={10}
            paddingLeft={10}
            paddingRight={10}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    const docEl = document.body.querySelector('x-layout-document') as LayoutDocumentElement | null;
    expect(docEl).not.toBeNull();

    await waitFor(() => {
      expect(docEl?.querySelectorAll('x-layout-page').length).toBe(1);
    });

    const colCountInput = screen.getByLabelText('단 수');
    fireEvent.change(colCountInput, { target: { value: '3' } });
    fireEvent.blur(colCountInput);

    await waitFor(() => {
      const pages = docEl?.querySelectorAll('x-layout-page');
      expect(pages?.length).toBe(1);
      const pageEl = pages?.[0] as LayoutPageElement | undefined;
      expect(Array.isArray(pageEl?.data.columns) ? pageEl.data.columns.length : 0).toBe(3);
    });
  });
});

describe('PageAddDialog 텍스트 스타일 미리보기', () => {
  it('텍스트 스타일 탭 선택 시 텍스트 미리보기를 렌더링한다', async () => {
    stubResourceInit();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            onSubmit={vi.fn()}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.queryByTestId('page-dialog-text-preview')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '문자·단락 서식' }));

    const textPreview = await screen.findByTestId('page-dialog-text-preview');
    const docEl = textPreview.querySelector('x-layout-document') as LayoutDocumentElement | null;
    expect(docEl).not.toBeNull();
    await waitFor(() => {
      expect(docEl?.querySelectorAll('x-layout-page').length).toBe(1);
      const pageEl = docEl?.querySelector('x-layout-page') as LayoutPageElement | null;
      expect(pageEl?.data.width).toBe(60);
      expect(pageEl?.data.height).toBe(120);
    });
  });
});

describe('MasterPageDialog 텍스트 스타일 미리보기', () => {
  it('텍스트 스타일 탭 선택 시 텍스트 미리보기를 렌더링한다', async () => {
    stubResourceInit();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <MasterPageDialog
            open={true}
            onOpenChange={vi.fn()}
            mode="create"
            masters={[]}
            initialPrefix="A"
            initialName="본문 마스터"
            initialPageCount={1}
            initialGeometry={{
              width: 210,
              height: 297,
              paddingTop: 10,
              paddingRight: 10,
              paddingBottom: 10,
              paddingLeft: 10,
              columns: 1,
              gap: 5,
            }}
            onSubmit={vi.fn()}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.queryByTestId('page-dialog-text-preview')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '문자·단락 서식' }));

    const textPreview = await screen.findByTestId('page-dialog-text-preview');
    const docEl = textPreview.querySelector('x-layout-document') as LayoutDocumentElement | null;
    expect(docEl).not.toBeNull();
    await waitFor(() => {
      expect(docEl?.querySelectorAll('x-layout-page').length).toBe(1);
      const pageEl = docEl?.querySelector('x-layout-page') as LayoutPageElement | null;
      expect(pageEl?.data.width).toBe(60);
      expect(pageEl?.data.height).toBe(120);
    });
  });
});
