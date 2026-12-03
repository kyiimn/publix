// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TooltipProvider } from '@publix/ui';
import { UnitProvider } from '../../../contexts/unit-context';
import { CharacterDecorationSection } from './character-decoration-section';
import { ParagraphSpacingSection } from './paragraph-spacing-section';
import { ParagraphListSection } from './paragraph-list-section';

afterEach(() => {
  cleanup();
});

const colorOptions = [
  { name: '검정', cyan: 0, magenta: 0, yellow: 0, black: 255 },
  { name: '빨강', cyan: 0, magenta: 255, yellow: 255, black: 0 },
];

describe('text-style sections', () => {
  it('CharacterDecorationSection은 밑줄/취소선/외곽선이 꺼졌을 때 색상 Select를 숨기고 켜졌을 때만 노출한다', () => {
    const { rerender } = render(
      <CharacterDecorationSection
        textStyle={{ underline: false, breakline: false, outline: 0 }}
        onTextStyleChange={vi.fn()}
        colorOptions={colorOptions}
        idPrefix="deco-off"
      />,
    );
    expect(screen.queryByText('밑줄 색상')).toBeNull();
    expect(screen.queryByText('취소선 색상')).toBeNull();
    expect(screen.queryByText('외곽선 색상')).toBeNull();

    rerender(
      <CharacterDecorationSection
        textStyle={{ underline: true, breakline: true, outline: 0.03 }}
        onTextStyleChange={vi.fn()}
        colorOptions={colorOptions}
        idPrefix="deco-on"
      />,
    );
    expect(screen.getByText('밑줄 색상')).toBeTruthy();
    expect(screen.getByText('취소선 색상')).toBeTruthy();
    expect(screen.getByText('외곽선 색상')).toBeTruthy();
  });

  it('ParagraphSpacingSection은 ToggleGroup 클릭 및 allowUnset 재클릭 해제를 지원한다', () => {
    const onParagraphStyleChange = vi.fn();
    render(
      <TooltipProvider>
        <UnitProvider companyUid="test-company">
          <ParagraphSpacingSection
            paragraphStyle={{ textAlign: 'left', verticalAlign: 'top' }}
            onParagraphStyleChange={onParagraphStyleChange}
            allowUnset
            idPrefix="spacing"
          />
        </UnitProvider>
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '가로 가운데 정렬' }));
    expect(onParagraphStyleChange).toHaveBeenLastCalledWith({ textAlign: 'center' });

    fireEvent.click(screen.getByRole('button', { name: '왼쪽 정렬' }));
    expect(onParagraphStyleChange).toHaveBeenLastCalledWith({ textAlign: undefined });
  });

  it('ParagraphListSection은 목록 비활성 시 단계/마커 컨트롤을 숨긴다', () => {
    const { rerender } = render(
      <ParagraphListSection
        listStyle={undefined}
        colorOptions={colorOptions}
        onChange={vi.fn()}
        idPrefix="list-none"
      />,
    );
    expect(screen.queryByLabelText('목록 단계 증가')).toBeNull();

    rerender(
      <ParagraphListSection
        listStyle={{ type: 'decimal', level: 0 }}
        colorOptions={colorOptions}
        onChange={vi.fn()}
        idPrefix="list-dec"
      />,
    );
    expect(screen.getByLabelText('목록 단계 증가')).toBeTruthy();
    expect(screen.getByLabelText('시작 번호')).toBeTruthy();
  });
});
