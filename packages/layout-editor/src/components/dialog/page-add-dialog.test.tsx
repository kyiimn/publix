import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MasterPageData, PageData } from 'layout-element/react';
import { LayoutPageElement } from 'layout-element/react';
import { UnitProvider } from '../../contexts/unit-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';

vi.mock('./page-add-preview', () => ({
  PageAddPreview: ({
    editableWidth,
    columnCount,
    helperNote,
    validationError,
  }: {
    editableWidth: number;
    columnCount: number;
    helperNote?: string;
    validationError?: string | null;
  }) => (
    <div data-testid="page-dialog-preview">
      <span>{editableWidth}</span>
      <span>{columnCount}</span>
      {helperNote && <span data-testid="page-dialog-helper-note">{helperNote}</span>}
      {validationError && <span data-testid="page-dialog-validation-error">{validationError}</span>}
    </div>
  ),
}));

vi.mock('layout-element/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('layout-element/react')>();
  return {
    ...actual,
    LayoutDocument: (): React.ReactElement => React.createElement('div', { 'data-layout-document-preview': '' }),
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

import { PageAddDialog } from './page-add-dialog';
import type { PageAddDefaults } from './page-add-spec';
import { DocumentSpecDialog } from './document-spec-dialog';
import { PageSpecDialog } from './page-spec-dialog';

afterEach(cleanup);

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
  paragraphStyle: { textAlign: 'justify' },
  textStyle: { fontSize: 10 },
};

const sampleMaster: MasterPageData = {
  id: 'm-1',
  prefix: 'A',
  name: '표지 마스터',
  pages: [
    {
      width: 148,
      height: 210,
      paddingTop: 12,
      paddingRight: 12,
      paddingBottom: 12,
      paddingLeft: 12,
      bleedTop: 5,
      bleedRight: 5,
      bleedBottom: 5,
      bleedLeft: 5,
      columns: [60, 60],
      gap: 4,
      paragraphStyle: { textAlign: 'center' },
      textStyle: { fontSize: 14 },
      children: [],
    },
  ],
};

describe('PageAddDialog', () => {
  it('기본 설정에 면 수·삽입 위치·면번호·섹션명을 노출하고 용지 규격 입력은 제외한다', () => {
    const onSubmit = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByText('적용할 마스터')).toBeTruthy();
    expect(screen.getByLabelText('면 수')).toBeTruthy();
    expect(screen.getByText('삽입 위치')).toBeTruthy();
    expect(screen.getByLabelText('면번호')).toBeTruthy();
    expect(screen.getByLabelText('섹션명')).toBeTruthy();
    expect(screen.getByText('단 설정')).toBeTruthy();
    expect(screen.getByText('문자·단락 서식')).toBeTruthy();
    expect(screen.queryByText('용지 규격')).toBeNull();

    fireEvent.change(screen.getByLabelText('면번호'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('섹션명'), { target: { value: '제2장' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      count: 1,
      position: 'after-active',
      page: {
        pageNumber: 5,
        sectionName: '제2장',
        width: 210,
        height: 297,
        bleedTop: 3,
      },
    });
  });

  it('마스터를 선택하면 마스터의 크기·여백·도련·단·스타일을 계승한다', () => {
    const onSubmit = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            masters={[sampleMaster]}
            defaultMasterId="m-1"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      count: 1,
      position: 'after-active',
      page: {
        masterId: 'm-1',
        width: 148,
        height: 210,
        paddingTop: 12,
        bleedTop: 5,
        columns: [60, 60],
        gap: 4,
        textStyle: expect.objectContaining({ fontSize: 14 }),
        paragraphStyle: expect.objectContaining({ textAlign: 'center' }),
      },
    });
  });
});

describe('PageSpecDialog', () => {
  it('좌측 규격 폼과 우측 미리보기를 렌더하고 단/스타일 탭 없이 규격을 제출한다', () => {
    const onSubmit = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageSpecDialog
            open={true}
            onOpenChange={onOpenChange}
            initialGeometry={{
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
            }}
            targetLabel="1면, 2면"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByText(/페이지 규격 설정 — 1면, 2면/)).toBeTruthy();
    expect(screen.getByText('용지 규격')).toBeTruthy();
    expect(screen.getByTestId('page-dialog-preview')).toBeTruthy();
    expect(screen.queryByText('단 설정')).toBeNull();
    expect(screen.queryByText('문자·단락 서식')).toBeNull();
    expect(screen.queryByText(/총 사용/)).toBeNull();
    expect(screen.getByText(/편집 영역/)).toBeTruthy();

    const widthInput = screen.getByLabelText('폭');
    fireEvent.change(widthInput, { target: { value: '180' } });
    fireEvent.blur(widthInput);
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      width: 180,
      height: 297,
      bleedTop: 3,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('마스터 슬롯 편집 시 대상 라벨을 제목에 표시하고 전체 적용 체크박스 상태를 전달한다', () => {
    const onSubmit = vi.fn();
    const onOpenChange = vi.fn();
    const origPointerEvent = window.PointerEvent;
    if (!window.PointerEvent) {
      (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = window.MouseEvent;
    }

    try {
      render(
        <FeaturesProvider features={resolveFeatures()}>
          <UnitProvider companyUid="test-company">
            <PageSpecDialog
              open={true}
              onOpenChange={onOpenChange}
              initialGeometry={{
                width: 210,
                height: 297,
                paddingTop: 10,
                paddingRight: 20,
                paddingBottom: 10,
                paddingLeft: 10,
                bleedTop: 0,
                bleedRight: 0,
                bleedBottom: 0,
                bleedLeft: 0,
              }}
              targetLabel="마스터 A-양면 (왼면)"
              applyToAllLabel="마스터의 모든 면에 동일 적용"
              defaultApplyToAll={false}
              onSubmit={onSubmit}
            />
          </UnitProvider>
        </FeaturesProvider>,
      );

      expect(screen.getByText(/페이지 규격 설정 — 마스터 A-양면 \(왼면\)/)).toBeTruthy();
      const checkbox = screen.getByRole('checkbox');
      expect(checkbox.getAttribute('aria-checked')).toBe('false');

      fireEvent.click(screen.getByRole('button', { name: '확인' }));
      expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ paddingRight: 20 }), false);

      fireEvent.click(checkbox);
      fireEvent.click(screen.getByRole('button', { name: '확인' }));
      expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ paddingRight: 20 }), true);
    } finally {
      if (origPointerEvent === undefined) {
        delete (window as unknown as { PointerEvent?: typeof PointerEvent }).PointerEvent;
      } else {
        window.PointerEvent = origPointerEvent;
      }
    }
  });
});

describe('LayoutPageElement 여백 점선 가이드', () => {
  it('여백이 설정된 페이지에서 visibleGuide에 따라 data-margin-guide가 표시·숨김된다', () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({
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
    const pageEl = document.createElement('x-layout-page') as LayoutPageElement;
    try {
      document.body.appendChild(pageEl);
      pageEl.data = {
        id: 'margin-test-page',
        width: 210,
        height: 297,
        paddingTop: 15,
        paddingRight: 20,
        paddingBottom: 15,
        paddingLeft: 10,
        columns: 1,
        gap: 0,
        paragraphStyle: {},
        textStyle: {},
      };

      const marginGuide = pageEl.shadowRoot?.querySelector<HTMLElement>('[data-margin-guide]');
      expect(marginGuide).not.toBeNull();
      expect(marginGuide!.style.border).toContain('dashed');
      expect(marginGuide!.style.left).toBe('10mm');
      expect(marginGuide!.style.top).toBe('15mm');
      expect(marginGuide!.style.width).toBe('180mm');
      expect(marginGuide!.style.height).toBe('267mm');

      pageEl.visibleGuide = false;
      expect(pageEl.shadowRoot?.querySelector('[data-margin-guide]')).toBeNull();

      pageEl.visibleGuide = true;
      expect(pageEl.shadowRoot?.querySelector('[data-margin-guide]')).not.toBeNull();
    } finally {
      pageEl.remove();
      rectSpy.mockRestore();
    }
  });
});

describe('DocumentSpecDialog', () => {
  it('기존 페이지 추가와 동일한 구성(기본 설정·단 설정·텍스트 스타일·미리보기)으로 문서 규격을 제출한다', () => {
    const onSubmit = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <DocumentSpecDialog
            open={true}
            onOpenChange={onOpenChange}
            defaults={baseDefaults}
            spreadPages={1}
            outputMode="pages"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByText('문서 규격 설정')).toBeTruthy();
    expect(screen.getByText('기본 설정')).toBeTruthy();
    expect(screen.getByText('단 설정')).toBeTruthy();
    expect(screen.getByText('문자·단락 서식')).toBeTruthy();
    expect(screen.getByText('용지 규격')).toBeTruthy();
    expect(screen.getByTestId('page-dialog-preview')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: '문자·단락 서식' }));
    expect(screen.getByTestId('page-dialog-text-preview')).toBeTruthy();
    expect(screen.getByTestId('page-dialog-text-preview').textContent).toContain('미리보기');
    fireEvent.click(screen.getByRole('tab', { name: '기본 설정' }));

    const widthInput = screen.getByLabelText('폭');
    fireEvent.change(widthInput, { target: { value: '250' } });
    fireEvent.blur(widthInput);
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      width: 250,
      height: 297,
      bleedTop: 3,
      gap: 5,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('펼침을 단면(1) → 2면(2)으로 동적 전환 시 라벨 즉시 전환, paddingLeft/Right 1:1 보존을 검증한다(시작 면 선택기 없음 — 번호로 표현)', () => {
    const origPointerEvent = window.PointerEvent;
    if (!window.PointerEvent) {
      (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = window.MouseEvent;
    }
    try {
      const onSubmit = vi.fn();
      render(
        <FeaturesProvider features={resolveFeatures()}>
          <UnitProvider companyUid="test-company">
            <DocumentSpecDialog
              open={true}
              onOpenChange={vi.fn()}
              defaults={{ ...baseDefaults, paddingLeft: 24, paddingRight: 12, bleedLeft: 0, bleedRight: 3, columns: [174] }}
              spreadPages={1}
              outputMode="pages"
              onSubmit={onSubmit}
            />
          </UnitProvider>
        </FeaturesProvider>,
      );

      // 초기 단면 상태: 좌측/우측 여백·도련 및 시작 면 미노출
      expect(screen.getByLabelText('좌측 여백')).toBeTruthy();
      expect(screen.getByLabelText('우측 여백')).toBeTruthy();
      expect(screen.getByLabelText('좌측 도련')).toBeTruthy();
      expect(screen.getByLabelText('우측 도련')).toBeTruthy();
      expect(screen.queryByLabelText('시작 면')).toBeNull();

      // 펼침 셀렉트를 2면으로 동적 전환
      const spreadTrigger = screen.getByLabelText('펼침');
      fireEvent.click(spreadTrigger);
      const option2 = screen.getByRole('option', { name: '2면' });
      fireEvent.pointerDown(option2);
      fireEvent.click(option2);

      expect(screen.getByLabelText('안쪽 여백')).toBeTruthy();
      expect(screen.getByLabelText('바깥쪽 여백')).toBeTruthy();
      expect(screen.getByLabelText('안쪽 도련')).toBeTruthy();
      expect(screen.getByLabelText('바깥쪽 도련')).toBeTruthy();
      // 시작 면 선택기는 인디자인 대조로 제거됐다(좌/우=페이지 번호 홀짝).
      expect(screen.queryByLabelText('시작 면')).toBeNull();
      expect(screen.getByTestId('page-dialog-helper-note').textContent).toContain(
        '안쪽/바깥쪽 여백·도련은 오른면(1면) 기준으로 미리보기되며',
      );

      fireEvent.click(screen.getByRole('button', { name: '확인' }));
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          spreadPages: 2,
          paddingLeft: 24,
          paddingRight: 12,
          bleedLeft: 0,
          bleedRight: 3,
        }),
      );
    } finally {
      if (origPointerEvent === undefined) {
        delete (window as unknown as { PointerEvent?: typeof PointerEvent }).PointerEvent;
      } else {
        window.PointerEvent = origPointerEvent;
      }
    }
  });
});

describe('인디자인 대칭 여백·도련 (PageSpecDialog & PageAddDialog)', () => {
  it('PageSpecDialog edgeMode=facing & previewFacingSide=left 시 안쪽/바깥쪽 라벨 및 제본선 배지를 표시한다', () => {
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageSpecDialog
            open={true}
            onOpenChange={vi.fn()}
            edgeMode="facing"
            previewFacingSide="left"
            initialGeometry={{
              width: 210,
              height: 297,
              paddingTop: 15,
              paddingRight: 10,
              paddingBottom: 15,
              paddingLeft: 22,
              bleedTop: 3,
              bleedRight: 3,
              bleedBottom: 3,
              bleedLeft: 0,
            }}
            onSubmit={vi.fn()}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByLabelText('안쪽 여백')).toBeTruthy();
    expect(screen.getByLabelText('바깥쪽 여백')).toBeTruthy();
    expect(screen.getByLabelText('안쪽 도련')).toBeTruthy();
    expect(screen.getByLabelText('바깥쪽 도련')).toBeTruthy();
    expect(screen.getByTestId('page-spec-spine-badge').textContent).toContain('제본선(안쪽): 우측');
  });

  it('PageAddDialog: 2면 마스터 선택 시 착지 슬롯(왼면 vs 오른면)에 맞는 마스터 슬롯 여백·도련을 승계한다', () => {
    const facingMaster: MasterPageData = {
      id: 'm-facing',
      prefix: 'B',
      name: '양면 마스터',
      pages: [
        {
          // slot 0 (왼면): L=10(outside), R=25(inside)
          width: 210,
          height: 297,
          paddingTop: 15,
          paddingRight: 25,
          paddingBottom: 15,
          paddingLeft: 10,
          bleedTop: 3,
          bleedRight: 0,
          bleedBottom: 3,
          bleedLeft: 3,
          columns: [175],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
        {
          // slot 1 (오른면): L=25(inside), R=10(outside)
          width: 210,
          height: 297,
          paddingTop: 15,
          paddingRight: 10,
          paddingBottom: 15,
          paddingLeft: 25,
          bleedTop: 3,
          bleedRight: 3,
          bleedBottom: 3,
          bleedLeft: 0,
          columns: [175],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };

    const existingPage1 = {
      id: 'p1',
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
    };
    const existingPage2 = { ...existingPage1, id: 'p2' };

    // 1면 뒤에 추가 → 2면(왼면, slot 0)
    const onSubmitLeft = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            masters={[facingMaster]}
            defaultMasterId="m-facing"
            spreadPages={2}
            existingPages={[existingPage1]}
            activePageId="p1"
            onSubmit={onSubmitLeft}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onSubmitLeft.mock.calls[0]?.[0]).toMatchObject({
      page: {
        paddingLeft: 10,
        paddingRight: 25,
        bleedLeft: 3,
        bleedRight: 0,
      },
    });

    cleanup();

    // 2면 뒤에 추가 → 3면(오른면, slot 1)
    const onSubmitRight = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            masters={[facingMaster]}
            defaultMasterId="m-facing"
            spreadPages={2}
            existingPages={[existingPage1, existingPage2]}
            activePageId="p2"
            onSubmit={onSubmitRight}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onSubmitRight.mock.calls[0]?.[0]).toMatchObject({
      page: {
        paddingLeft: 25,
        paddingRight: 10,
        bleedLeft: 0,
        bleedRight: 3,
      },
    });
  });

  it('PageAddDialog: 열린 상태에서 면번호를 동적으로 타이핑해 착지 슬롯이 바뀌어도 입력값이 초기화되지 않고 슬롯 기하만 갱신된다', () => {
    const facingMaster: MasterPageData = {
      id: 'm-facing-dyn',
      prefix: 'C',
      name: '동적 마스터',
      pages: [
        {
          // slot 0 (왼면): L=10, R=25
          width: 210,
          height: 297,
          paddingTop: 15,
          paddingRight: 25,
          paddingBottom: 15,
          paddingLeft: 10,
          bleedTop: 3,
          bleedRight: 0,
          bleedBottom: 3,
          bleedLeft: 3,
          columns: [175],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
        {
          // slot 1 (오른면): L=25, R=10
          width: 210,
          height: 297,
          paddingTop: 15,
          paddingRight: 10,
          paddingBottom: 15,
          paddingLeft: 25,
          bleedTop: 3,
          bleedRight: 3,
          bleedBottom: 3,
          bleedLeft: 0,
          columns: [175],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };

    const existingPage1 = {
      id: 'p1',
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
    };

    const onSubmit = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            masters={[facingMaster]}
            defaultMasterId="m-facing-dyn"
            spreadPages={2}
            existingPages={[existingPage1]}
            activePageId="p1"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    // 섹션명 입력 후, 면번호를 '3'(오른면, slot 1)으로 동적 변경
    const sectionInput = screen.getByLabelText('섹션명') as HTMLInputElement;
    const pageNumInput = screen.getByLabelText('면번호') as HTMLInputElement;
    fireEvent.change(sectionInput, { target: { value: '제3장' } });
    fireEvent.change(pageNumInput, { target: { value: '3' } });

    // 폼이 초기화되지 않고 입력값이 유지됨
    expect(sectionInput.value).toBe('제3장');
    expect(pageNumInput.value).toBe('3');

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        page: expect.objectContaining({
          pageNumber: 3,
          sectionName: '제3장',
          paddingLeft: 25,
          paddingRight: 10,
          bleedLeft: 0,
          bleedRight: 3,
        }),
      }),
    );
  });

  it('PageAddDialog: 마스터 미사용 상태로 왼면에 추가 시 문서 기본 여백·도련을 왼면 기준으로 대칭 반전한다', () => {
    const existingPage1 = {
      id: 'p1',
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
    };

    const onSubmit = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={{
              ...baseDefaults,
              paddingLeft: 24,
              paddingRight: 12,
              bleedLeft: 0,
              bleedRight: 3,
              columns: [174],
            }}
            masters={[]}
            spreadPages={2}
            existingPages={[existingPage1]}
            activePageId="p1"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    // p1(1면, 오른면) 뒤 → 2면(왼면): L=12, R=24, bleedL=3, bleedR=0
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        page: expect.objectContaining({
          paddingLeft: 12,
          paddingRight: 24,
          bleedLeft: 3,
          bleedRight: 0,
        }),
      }),
    );
  });

  it('Bug 4·5 회귀: PageSpecDialog 혼합 선택(single) 시 오른면 예시 안내+제본선 배지 동시 표시 및 DocumentSpecDialog facing 검증 문구', () => {
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageSpecDialog
            open={true}
            onOpenChange={vi.fn()}
            edgeMode="facing"
            previewFacingSide="single"
            initialGeometry={{
              width: 210,
              height: 297,
              paddingTop: 15,
              paddingRight: 10,
              paddingBottom: 15,
              paddingLeft: 20,
              bleedTop: 0,
              bleedRight: 0,
              bleedBottom: 0,
              bleedLeft: 0,
            }}
            onSubmit={vi.fn()}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByTestId('page-spec-spine-badge').textContent).toContain('제본선(안쪽): 좌측');
    expect(screen.getByText('안쪽/바깥쪽 기준 (오른면 예시)')).toBeTruthy();

    cleanup();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <DocumentSpecDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={{ ...baseDefaults, width: 100, paddingLeft: 60, paddingRight: 50 }}
            spreadPages={2}
            outputMode="spreads"
            onSubmit={vi.fn()}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByTestId('page-dialog-validation-error').textContent).toBe(
      '안쪽/바깥쪽 여백의 합이 지면 폭보다 큽니다.',
    );
  });

  it('PageAddDialog: 면번호 입력 후 취소 → 재열림 시 초기 착지 슬롯(2면 왼면) 기하로 즉시 복원된다', () => {
    const facingMaster: MasterPageData = {
      id: 'm-reopen',
      prefix: 'D',
      name: '재열림',
      pages: [
        {
          width: 210,
          height: 297,
          paddingTop: 15,
          paddingRight: 25,
          paddingBottom: 15,
          paddingLeft: 10,
          bleedTop: 3,
          bleedRight: 0,
          bleedBottom: 3,
          bleedLeft: 3,
          columns: [175],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
        {
          width: 210,
          height: 297,
          paddingTop: 15,
          paddingRight: 10,
          paddingBottom: 15,
          paddingLeft: 25,
          bleedTop: 3,
          bleedRight: 3,
          bleedBottom: 3,
          bleedLeft: 0,
          columns: [175],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };
    const existingPage1 = {
      id: 'p1',
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
    };
    const onSubmit = vi.fn();
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={onOpenChange}
            defaults={baseDefaults}
            masters={[facingMaster]}
            defaultMasterId="m-reopen"
            spreadPages={2}
            existingPages={[existingPage1]}
            activePageId="p1"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    // 면번호 '3'(오른면) 입력 후 취소(close)
    fireEvent.change(screen.getByLabelText('면번호'), { target: { value: '3' } });
    rerender(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={false}
            onOpenChange={onOpenChange}
            defaults={baseDefaults}
            masters={[facingMaster]}
            defaultMasterId="m-reopen"
            spreadPages={2}
            existingPages={[existingPage1]}
            activePageId="p1"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );
    // 재열림 → 초기 착지 슬롯(2면 왼면, slot 0: L=10, R=25)으로 복원
    rerender(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={onOpenChange}
            defaults={baseDefaults}
            masters={[facingMaster]}
            defaultMasterId="m-reopen"
            spreadPages={2}
            existingPages={[existingPage1]}
            activePageId="p1"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        page: expect.objectContaining({
          paddingLeft: 10,
          paddingRight: 25,
          bleedLeft: 3,
          bleedRight: 0,
        }),
      }),
    );
  });
});

describe('PageAddDialog — 면 수·삽입 위치·마스터 문맥 상속 (D-04/D-05/D-07)', () => {
  it('면 수 3으로 제출하면 요청 count=3·position=after-active로 전달한다', () => {
    const onSubmit = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.change(screen.getByLabelText('면 수'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      count: 3,
      position: 'after-active',
    });
  });

  it('삽입 위치를 문서 끝으로 변경하면 요청 position이 end가 된다', () => {
    const origPointerEvent = window.PointerEvent;
    if (!window.PointerEvent) {
      (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = window.MouseEvent;
    }
    try {
      const onSubmit = vi.fn();
      render(
        <FeaturesProvider features={resolveFeatures()}>
          <UnitProvider companyUid="test-company">
            <PageAddDialog
              open={true}
              onOpenChange={vi.fn()}
              defaults={baseDefaults}
              onSubmit={onSubmit}
            />
          </UnitProvider>
        </FeaturesProvider>,
      );

      fireEvent.click(screen.getByLabelText('삽입 위치'));
      const endOption = screen.getByRole('option', { name: '문서 끝' });
      fireEvent.pointerDown(endOption);
      fireEvent.click(endOption);
      fireEvent.click(screen.getByRole('button', { name: '확인' }));

      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ position: 'end' });
    } finally {
      if (origPointerEvent === undefined) {
        delete (window as unknown as { PointerEvent?: typeof PointerEvent }).PointerEvent;
      } else {
        window.PointerEvent = origPointerEvent;
      }
    }
  });

  it('삽입 위치 기본(after-active)은 착지 슬롯의 마스터 기하로 사양을 구성한다 (D-05)', () => {
    const multi: MasterPageData = {
      id: 'm-multi',
      prefix: 'M',
      name: '양면 마스터',
      pages: [
        { width: 180, height: 260, paddingLeft: 24, paddingRight: 12, columns: [144], gap: 5, paragraphStyle: {}, textStyle: {}, children: [] },
        { width: 210, height: 297, paddingLeft: 12, paddingRight: 24, columns: [174], gap: 5, paragraphStyle: {}, textStyle: {}, children: [] },
      ],
    };
    const existingPage: PageData = {
      id: 'p1', width: 210, height: 297, columns: 1, gap: 0,
      paragraphStyle: {}, textStyle: {}, masterId: 'm-multi',
    };
    const onSubmit = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            masters={[multi]}
            defaultMasterId="m-multi"
            spreadPages={2}
            existingPages={[existingPage]}
            activePageId="p1"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    // p1(1면·오른면) 뒤(after-active) → 착지 2면(왼면) 슬롯 0 → width 180
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      position: 'after-active',
      page: { width: 180, paddingLeft: 24, paddingRight: 12 },
    });
  });

  it('삽입 위치를 문서 처음으로 변경하면 착지 슬롯 기하로 갱신한다 (D-05)', () => {
    const origPointerEvent = window.PointerEvent;
    if (!window.PointerEvent) {
      (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = window.MouseEvent;
    }
    try {
      const multi: MasterPageData = {
        id: 'm-multi',
        prefix: 'M',
        name: '양면 마스터',
        pages: [
          { width: 180, height: 260, paddingLeft: 24, paddingRight: 12, columns: [144], gap: 5, paragraphStyle: {}, textStyle: {}, children: [] },
          { width: 210, height: 297, paddingLeft: 12, paddingRight: 24, columns: [174], gap: 5, paragraphStyle: {}, textStyle: {}, children: [] },
        ],
      };
      const existingPage: PageData = {
        id: 'p1', width: 210, height: 297, columns: 1, gap: 0,
        paragraphStyle: {}, textStyle: {}, masterId: 'm-multi',
      };
      const onSubmit = vi.fn();
      render(
        <FeaturesProvider features={resolveFeatures()}>
          <UnitProvider companyUid="test-company">
            <PageAddDialog
              open={true}
              onOpenChange={vi.fn()}
              defaults={baseDefaults}
              masters={[multi]}
              defaultMasterId="m-multi"
              spreadPages={2}
              existingPages={[existingPage]}
              activePageId="p1"
              onSubmit={onSubmit}
            />
          </UnitProvider>
        </FeaturesProvider>,
      );

      fireEvent.click(screen.getByLabelText('삽입 위치'));
      const startOption = screen.getByRole('option', { name: '문서 처음' });
      fireEvent.pointerDown(startOption);
      fireEvent.click(startOption);
      fireEvent.click(screen.getByRole('button', { name: '확인' }));

      // start → 착지 1면(오른면) 슬롯 1 → width 210 (근사치가 아닌 정확 예측)
      expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
        position: 'start',
        page: { width: 210, paddingLeft: 12, paddingRight: 24 },
      });
    } finally {
      if (origPointerEvent === undefined) {
        delete (window as unknown as { PointerEvent?: typeof PointerEvent }).PointerEvent;
      } else {
        window.PointerEvent = origPointerEvent;
      }
    }
  });

  it('면번호가 explicit이면 삽입 위치를 비활성화한다', () => {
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

    const positionTrigger = screen.getByLabelText('삽입 위치') as HTMLButtonElement;
    expect(positionTrigger.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('면번호'), { target: { value: '5' } });
    expect((screen.getByLabelText('삽입 위치') as HTMLButtonElement).disabled).toBe(true);
  });

  it('활성 면의 마스터를 문서 기본 마스터보다 우선해 초기 선택한다', () => {
    const masterA: MasterPageData = {
      id: 'm-a',
      prefix: 'A',
      name: '기본 마스터',
      pages: [
        {
          width: 180,
          height: 260,
          columns: [160],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };
    const masterB: MasterPageData = {
      id: 'm-b',
      prefix: 'B',
      name: '활성 면 마스터',
      pages: [
        {
          width: 210,
          height: 297,
          paddingLeft: 12,
          paddingRight: 12,
          columns: [186],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };
    const existingPageWithMaster = {
      id: 'p1',
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      masterId: 'm-b',
    };
    const onSubmit = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            masters={[masterA, masterB]}
            defaultMasterId="m-a"
            existingPages={[existingPageWithMaster]}
            activePageId="p1"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      page: {
        masterId: 'm-b',
        width: 210,
        height: 297,
        paddingLeft: 12,
        paddingRight: 12,
      },
    });
  });

  it('활성 면에 마스터가 없으면 defaultMasterId로 폴백한다', () => {
    const masterA: MasterPageData = {
      id: 'm-a',
      prefix: 'A',
      name: '기본 마스터',
      pages: [
        {
          width: 180,
          height: 260,
          columns: [160],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };
    const masterB: MasterPageData = {
      id: 'm-b',
      prefix: 'B',
      name: '다른 마스터',
      pages: [
        {
          width: 210,
          height: 297,
          columns: [190],
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };
    const activeWithoutMaster = {
      id: 'p1',
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
    };
    const onSubmit = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            masters={[masterB, masterA]}
            defaultMasterId="m-a"
            existingPages={[activeWithoutMaster]}
            activePageId="p1"
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      page: { masterId: 'm-a', width: 180, height: 260 },
    });
  });

  it('면 수가 0 또는 101이면 확인 버튼을 비활성화한다', () => {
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

    const countInput = screen.getByLabelText('면 수');
    const confirmButton = screen.getByRole('button', { name: '확인' }) as HTMLButtonElement;

    fireEvent.change(countInput, { target: { value: '0' } });
    expect(confirmButton.disabled).toBe(true);

    fireEvent.change(countInput, { target: { value: '101' } });
    expect(confirmButton.disabled).toBe(true);

    fireEvent.change(countInput, { target: { value: '100' } });
    expect(confirmButton.disabled).toBe(false);
  });

  it('explicit 면번호와 면 수 > 1을 함께 제출하면 요청에 그대로 전달한다', () => {
    const onSubmit = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PageAddDialog
            open={true}
            onOpenChange={vi.fn()}
            defaults={baseDefaults}
            onSubmit={onSubmit}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.change(screen.getByLabelText('면 수'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('면번호'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      count: 3,
      page: { pageNumber: 5 },
    });
  });
});
