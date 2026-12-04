import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FeaturesProvider, UnitProvider, resolveFeatures } from '@publix/layout-editor';
import type { MediaResponse, PageStructResponse } from '@publix/cts-dto';
import { PageStructDialog } from './page-struct-dialog';

afterEach(() => {
  cleanup();
});

vi.mock('@publix/layout-editor', async () => {
  const actual = await vi.importActual<typeof import('@publix/layout-editor')>('@publix/layout-editor');
  return {
    ...actual,
    LayoutEditor: () => <div data-testid="mock-layout-editor" />,
  };
});

vi.mock('@publix/core', async () => {
  const actual = await vi.importActual<typeof import('@publix/core')>('@publix/core');
  return {
    ...actual,
    fetchApi: vi.fn(async (url: string) => {
      if (url.startsWith('/code/font-info')) {
        return { items: [{ name: 'Pretendard' }] };
      }
      if (url.startsWith('/code/color-info')) {
        return { items: [{ name: 'black', cyan: 0, magenta: 0, yellow: 0, black: 100 }] };
      }
      if (url.startsWith('/admin/text-style-preset')) {
        return {
          items: [
            {
              uid: 'preset-1',
              mediaUid: 'm-1',
              styleType: 'PARAGRAPH',
              name: '본문',
              sort: 0,
              isUse: true,
              data: { textStyle: { fontFamily: 'Pretendard', color: 'black', fontSize: 11 }, paragraphStyle: { lineGap: 15 } },
              createdAt: '',
              updatedAt: '',
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
        };
      }
      return null;
    }),
  };
});

const MEDIAS: MediaResponse[] = [
  {
    uid: '11111111-1111-4111-8111-111111111111',
    companyUid: 'c-1',
    companyName: '테스트 회사',
    mediaId: 1,
    name: '테스트 매체',
    pressNum: 1,
    serverJobTime: null,
    publishDays: [1, 2, 3, 4, 5],
    isUse: true,
    aiType: null,
  },
];

const EXISTING_STRUCT: PageStructResponse = {
  uid: '22222222-2222-4222-8222-222222222222',
  mediaUid: '11111111-1111-4111-8111-111111111111',
  companyUid: 'c-1',
  companyName: '테스트 회사',
  mediaName: '테스트 매체',
  name: '기본 지면',
  sort: 0,
  isUse: true,
  data: {
    width: 391,
    height: 545,
    paddingTop: 10,
    paddingBottom: 10,
    paddingLeft: 10,
    paddingRight: 10,
    columns: [371],
    gap: 5,
    styleName: '본문',
    textStyle: { fontFamily: 'Pretendard', color: 'black', fontSize: 10 },
    paragraphStyle: { lineGap: 14 },
  },
};

describe('PageStructDialog', () => {
  it('renders TextStyleCategoryEditor and preserves styleName on submit', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <UnitProvider companyUid="">
        <FeaturesProvider features={resolveFeatures()}>
          <PageStructDialog
            open
            onOpenChange={vi.fn()}
            onSaved={vi.fn()}
            pageStruct={EXISTING_STRUCT}
            onLoadData={vi.fn().mockResolvedValue(EXISTING_STRUCT)}
            onLoadMediaList={vi.fn().mockResolvedValue(MEDIAS)}
            onSubmit={onSubmit}
            onDelete={vi.fn()}
          />
        </FeaturesProvider>
      </UnitProvider>,
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('기본 지면')).toBeTruthy();
    });

    const styleTab = screen.getByRole('tab', { name: '문자·단락 서식' });
    fireEvent.click(styleTab);

    await waitFor(() => {
      expect(screen.getByText('기본 단락 스타일')).toBeTruthy();
      expect(screen.getByRole('button', { name: /기본 문자 서식/ })).toBeTruthy();
    });

    const submitBtn = screen.getByRole('button', { name: '저장' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    const [submittedForm, submittedTextStyle, submittedParagraphStyle] = onSubmit.mock.calls[0]!;
    expect(submittedForm.styleName).toBe('본문');
    expect(submittedTextStyle).toEqual({ fontFamily: 'Pretendard', color: 'black', fontSize: 10 });
    expect(submittedParagraphStyle).toEqual({ lineGap: 14 });
  });

  it('creates new PageStruct with styleName without emitting 25 default keys that shadow styleName', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <UnitProvider companyUid="">
        <FeaturesProvider features={resolveFeatures()}>
          <PageStructDialog
            open
            onOpenChange={vi.fn()}
            onSaved={vi.fn()}
            pageStruct={undefined}
            mediaUid={MEDIAS[0]!.uid}
            onLoadData={vi.fn()}
            onLoadMediaList={vi.fn().mockResolvedValue(MEDIAS)}
            onSubmit={onSubmit}
            onDelete={vi.fn()}
          />
        </FeaturesProvider>
      </UnitProvider>,
    );

    fireEvent.change(screen.getByLabelText(/규격명/), { target: { value: '신규 지면' } });
    fireEvent.click(screen.getByRole('tab', { name: '문자·단락 서식' }));

    await waitFor(() => {
      expect(screen.getByTestId('page-struct-style-trigger')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('page-struct-style-trigger'));
    await waitFor(() => {
      expect(screen.getByRole('option', { name: '본문' })).toBeTruthy();
    });
    const option = screen.getByRole('option', { name: '본문' });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    await waitFor(() => {
      expect(screen.getByTestId('page-struct-style-trigger').textContent).toContain('본문');
    });

    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    const [submittedForm, submittedTextStyle, submittedParagraphStyle] = onSubmit.mock.calls[0]!;
    expect(submittedForm.styleName).toBe('본문');
    expect(submittedTextStyle).toEqual({});
    expect(submittedParagraphStyle).toEqual({});
  });
});
