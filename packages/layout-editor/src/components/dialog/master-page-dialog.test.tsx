import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UnitProvider } from '../../contexts/unit-context';

vi.mock('./page-add-preview', () => ({
  PageAddPreview: ({ editableWidth, columnCount }: { editableWidth: number; columnCount: number }) => (
    <div data-testid="master-page-preview">
      <span>미리보기</span>
      <span>{editableWidth}</span>
      <span>{columnCount}</span>
    </div>
  ),
}));

import { MasterPageDialog } from './master-page-dialog';

afterEach(cleanup);

const renderWithUnits = (ui: React.ReactElement) =>
  render(<UnitProvider companyUid="test-company">{ui}</UnitProvider>);

describe('MasterPageDialog', () => {
  it('생성 모드에서 용지규격, 단 설정/텍스트 스타일 탭, 미리보기와 접두사/이름 입력을 렌더하고 제출한다', () => {
    const onSubmit = vi.fn();
    const onOpenChange = vi.fn();

    renderWithUnits(
      <MasterPageDialog
        open={true}
        onOpenChange={onOpenChange}
        mode="create"
        masters={[]}
        initialPrefix="A"
        initialName="본문 마스터"
        initialPageCount={2}
        initialGeometry={{
          width: 210,
          height: 297,
          paddingTop: 15,
          paddingRight: 15,
          paddingBottom: 15,
          paddingLeft: 15,
          columns: 2,
          gap: 5,
        }}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByText('새 마스터 페이지')).toBeTruthy();
    expect(screen.getByText('기본 설정')).toBeTruthy();
    expect(screen.queryByText('용지 규격')).toBeNull();
    expect(screen.getByText('단 설정')).toBeTruthy();
    expect(screen.getByText('문자·단락 서식')).toBeTruthy();
    expect(screen.getByTestId('master-page-preview')).toBeTruthy();

    const prefixInput = screen.getByLabelText('접두사') as HTMLInputElement;
    const nameInput = screen.getByLabelText('이름') as HTMLInputElement;
    expect(prefixInput.value).toBe('A');
    expect(nameInput.value).toBe('본문 마스터');

    fireEvent.change(nameInput, { target: { value: '챕터 마스터' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      prefix: 'A',
      name: '챕터 마스터',
      basedOnMasterId: null,
      pageCount: 2,
      syncConnectedPages: true,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('수정 모드에서는 연결된 페이지 여백/단 동기화 체크박스를 표시한다', () => {
    const onSubmit = vi.fn();
    renderWithUnits(
      <MasterPageDialog
        open={true}
        onOpenChange={vi.fn()}
        mode="edit"
        masters={[
          {
            id: 'm1',
            prefix: 'A',
            name: '기본',
            pages: [{ width: 210, height: 297, columns: 2, gap: 5, paragraphStyle: {}, textStyle: {} }],
          },
        ]}
        editingMasterId="m1"
        initialPrefix="A"
        initialName="기본"
        initialPageCount={1}
        initialGeometry={{
          width: 210,
          height: 297,
          paddingTop: 10,
          paddingRight: 10,
          paddingBottom: 10,
          paddingLeft: 10,
          columns: 2,
          gap: 5,
        }}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByText('마스터 페이지 옵션')).toBeTruthy();
    expect(screen.getByText('연결된 페이지의 여백 및 단 설정 동기화')).toBeTruthy();
  });

  it('3면·4면 다면 마스터 구성을 표시하고 제출한다', () => {
    const onSubmit = vi.fn();
    renderWithUnits(
      <MasterPageDialog
        open={true}
        onOpenChange={vi.fn()}
        mode="create"
        masters={[]}
        initialPrefix="T"
        initialName="3단 접지"
        initialPageCount={3}
        initialGeometry={{
          width: 210,
          height: 297,
          paddingTop: 10,
          paddingRight: 10,
          paddingBottom: 10,
          paddingLeft: 10,
          columns: 1,
          gap: 0,
        }}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByText('3면')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      prefix: 'T',
      name: '3단 접지',
      pageCount: 3,
    });
  });
});
