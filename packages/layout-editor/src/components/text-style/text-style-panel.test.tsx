// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UnitProvider } from '../../contexts/unit-context';
import { TextStylePanel } from './text-style-panel';

afterEach(() => {
  cleanup();
});

const fontOptions = [{ name: 'Pretendard' }, { name: 'Noto Serif KR' }];
const colorOptions = [
  { name: '검정', cyan: 0, magenta: 0, yellow: 0, black: 255 },
  { name: '빨강', cyan: 0, magenta: 255, yellow: 255, black: 0 },
];

describe('TextStylePanel (3열 DTP 레이아웃 · Select 전환 · 외곽선 두께 UnitInput)', () => {
  it('문자 스타일과 문단 스타일 섹션을 분리하고 3열 그리드로 렌더링한다', () => {
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <TextStylePanel
          textStyle={{ fontFamily: 'Pretendard', fontWeight: 400, fontStyle: 'normal', outline: 0.02 }}
          paragraphStyle={{ textAlign: 'left', verticalAlign: 'top', wordWrap: false }}
          onTextStyleChange={vi.fn()}
          onParagraphStyleChange={vi.fn()}
          fontOptions={fontOptions}
          colorOptions={colorOptions}
        />
      </UnitProvider>,
    );

    expect(screen.getByText('문자')).toBeTruthy();
    expect(screen.getByText('문단')).toBeTruthy();
    const grids = container.querySelectorAll('.grid-cols-3');
    expect(grids.length).toBe(3);
  });

  it('외곽선은 em 단위 UnitInput으로 동작하며 두께 변경 및 비우기(undefined)를 전달한다', () => {
    const onTextStyleChange = vi.fn();
    render(
      <UnitProvider companyUid="test-company">
        <TextStylePanel
          textStyle={{ outline: 0.02 }}
          paragraphStyle={{}}
          onTextStyleChange={onTextStyleChange}
          onParagraphStyleChange={vi.fn()}
          fontOptions={fontOptions}
          colorOptions={colorOptions}
        />
      </UnitProvider>,
    );

    const outlineInput = screen.getByLabelText('외곽선') as HTMLInputElement;
    expect(outlineInput.value).toBe('0.02');

    fireEvent.change(outlineInput, { target: { value: '0.05' } });
    fireEvent.blur(outlineInput);
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ outline: 0.05 });

    fireEvent.change(outlineInput, { target: { value: '' } });
    fireEvent.blur(outlineInput);
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ outline: undefined });
  });

  it('기울임·밑줄·취소선·가로/세로 정렬·워드랩이 콤보(combobox)로 렌더링된다', () => {
    render(
      <UnitProvider companyUid="test-company">
        <TextStylePanel
          textStyle={{ fontStyle: 'italic', underline: true, breakline: false }}
          paragraphStyle={{ textAlign: 'center', verticalAlign: 'bottom', wordWrap: true }}
          onTextStyleChange={vi.fn()}
          onParagraphStyleChange={vi.fn()}
          fontOptions={fontOptions}
          colorOptions={colorOptions}
          showUndefinedOption
        />
      </UnitProvider>,
    );

    const comboboxes = screen.getAllByRole('combobox');
    // 문자: 글꼴, 굵기, 기울임, 색상, 밑줄, 취소선, 밑줄색상, 취소선색상, 외곽선색상 (9개)
    // 문단: 가로정렬, 세로정렬, 행두걸침, 행말걸침, 워드랩, 목록유형, 마커정렬 (7개) => 총 16개
    expect(comboboxes.length).toBe(16);
    expect(screen.getByText('이탤릭')).toBeTruthy();
    expect(screen.getByText('가운데 정렬')).toBeTruthy();
    expect(screen.getByText('아래쪽 정렬')).toBeTruthy();
  });

  it('textFrameDisabled=true일 때 문단 섹션 컨트롤만 비활성화한다', () => {
    render(
      <UnitProvider companyUid="test-company">
        <TextStylePanel
          textStyle={{ outline: 0 }}
          paragraphStyle={{ firstLineIndent: 2 }}
          onTextStyleChange={vi.fn()}
          onParagraphStyleChange={vi.fn()}
          fontOptions={fontOptions}
          colorOptions={colorOptions}
          textFrameDisabled
        />
      </UnitProvider>,
    );

    const outlineInput = screen.getByLabelText('외곽선') as HTMLInputElement;
    const indentInput = screen.getByLabelText('첫 줄 들여쓰기') as HTMLInputElement;
    expect(outlineInput.disabled).toBe(false);
    expect(indentInput.disabled).toBe(true);
  });
});
