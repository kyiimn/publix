import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MasterPageData } from 'layout-element/react';
import { UnitProvider } from '../../contexts/unit-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';

vi.mock('./page-add-preview', () => ({
  PageAddPreview: ({ editableWidth, columnCount }: { editableWidth: number; columnCount: number }) => (
    <div data-testid="page-dialog-preview">
      <span>{editableWidth}</span>
      <span>{columnCount}</span>
    </div>
  ),
}));

import { PageAddDialog, type PageAddDefaults } from './page-add-dialog';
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
  it('기본 설정에 면번호·섹션명만 노출하고 용지 규격 입력은 제외한다', () => {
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
    expect(screen.getByLabelText('면번호')).toBeTruthy();
    expect(screen.getByLabelText('섹션명')).toBeTruthy();
    expect(screen.getByText('단 설정')).toBeTruthy();
    expect(screen.getByText('텍스트 스타일')).toBeTruthy();
    expect(screen.queryByText('용지 규격')).toBeNull();

    fireEvent.change(screen.getByLabelText('면번호'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('섹션명'), { target: { value: '제2장' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      pageNumber: 5,
      sectionName: '제2장',
      width: 210,
      height: 297,
      bleedTop: 3,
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
      masterId: 'm-1',
      width: 148,
      height: 210,
      paddingTop: 12,
      bleedTop: 5,
      columns: [60, 60],
      gap: 4,
      textStyle: expect.objectContaining({ fontSize: 14 }),
      paragraphStyle: expect.objectContaining({ textAlign: 'center' }),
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

    expect(screen.getByText('페이지 규격 설정')).toBeTruthy();
    expect(screen.getByText('용지 규격')).toBeTruthy();
    expect(screen.getByTestId('page-dialog-preview')).toBeTruthy();
    expect(screen.queryByText('단 설정')).toBeNull();
    expect(screen.queryByText('텍스트 스타일')).toBeNull();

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
    expect(screen.getByText('텍스트 스타일')).toBeTruthy();
    expect(screen.getByText('용지 규격')).toBeTruthy();
    expect(screen.getByTestId('page-dialog-preview')).toBeTruthy();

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
});
