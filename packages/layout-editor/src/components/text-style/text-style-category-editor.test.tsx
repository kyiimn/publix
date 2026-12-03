// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UnitProvider } from '../../contexts/unit-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { TextStyleCategoryEditor } from './text-style-category-editor';

afterEach(() => {
  cleanup();
});

const fontOptions = [{ name: 'Pretendard' }];
const colorOptions = [{ name: '검정', cyan: 0, magenta: 0, yellow: 0, black: 255 }];

describe('TextStyleCategoryEditor', () => {
  it('좌측 카테고리 전환 시 해당 섹션만 렌더링한다', () => {
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <TextStyleCategoryEditor
            textStyle={{ fontFamily: 'Pretendard', fontSize: 4 }}
            paragraphStyle={{}}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={vi.fn()}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByLabelText('크기')).toBeTruthy();
    expect(screen.queryByLabelText('자간')).toBeNull();

    fireEvent.click(screen.getByTestId('style-category-advanced'));
    expect(screen.getByLabelText('자간')).toBeTruthy();
    expect(screen.queryByLabelText('크기')).toBeNull();
  });

  it('mode="character"일 때 문단/목록/조판 카테고리를 숨긴다', () => {
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <TextStyleCategoryEditor
            textStyle={{}}
            paragraphStyle={{}}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={vi.fn()}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
            mode="character"
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByTestId('style-category-basic')).toBeTruthy();
    expect(screen.queryByTestId('style-category-spacing')).toBeNull();
    expect(screen.queryByTestId('style-category-list')).toBeNull();
    expect(screen.queryByTestId('style-category-composition')).toBeNull();
  });

  it('allowUnset일 때 카테고리 초기화 버튼이 해당 카테고리의 키만 undefined로 방출한다', () => {
    const onTextStyleChange = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <TextStyleCategoryEditor
            textStyle={{ fontFamily: 'Pretendard', fontSize: 4 }}
            paragraphStyle={{}}
            onTextStyleChange={onTextStyleChange}
            onParagraphStyleChange={vi.fn()}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
            allowUnset
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByTestId('reset-category-basic'));
    expect(onTextStyleChange).toHaveBeenCalledWith({
      fontFamily: undefined,
      fontWeight: undefined,
      fontStyle: undefined,
      fontSize: undefined,
      color: undefined,
    });
  });

  it('features.lists === false일 때 목록 카테고리를 숨기고 fieldErrors 배지를 표시한다', () => {
    render(
      <FeaturesProvider features={resolveFeatures({ lists: false })}>
        <UnitProvider companyUid="test-company">
          <TextStyleCategoryEditor
            textStyle={{}}
            paragraphStyle={{}}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={vi.fn()}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
            fieldErrors={{ fontSize: ['오류'] }}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.queryByTestId('style-category-list')).toBeNull();
    expect(screen.getByLabelText('오류 있음')).toBeTruthy();
  });

  it('paragraphDisabled=true일 때 문단 카테고리 컨트롤만 비활성화한다', () => {
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <TextStyleCategoryEditor
            textStyle={{ outline: 0 }}
            paragraphStyle={{ firstLineIndent: 2 }}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={vi.fn()}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
            paragraphDisabled
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByTestId('style-category-decoration'));
    const outlineInput = screen.getByLabelText('외곽선') as HTMLInputElement;
    expect(outlineInput.disabled).toBe(false);

    fireEvent.click(screen.getByTestId('style-category-spacing'));
    const indentInput = screen.getByLabelText('첫 줄 들여쓰기') as HTMLInputElement;
    expect(indentInput.disabled).toBe(true);
  });

  it('다이얼로그 규격(bg-background 미사용 및 rounded-none 적용)을 따른다', () => {
    const { container } = render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <TextStyleCategoryEditor
            textStyle={{ fontFamily: 'Pretendard', fontSize: 4 }}
            paragraphStyle={{}}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={vi.fn()}
            fontOptions={fontOptions}
            colorOptions={colorOptions}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    const nav = screen.getByRole('navigation', { name: '스타일 카테고리' });
    const panelContainer = nav.parentElement!;
    expect(panelContainer.className).not.toContain('bg-background');
    expect(panelContainer.className).not.toContain('rounded-md');
    expect(panelContainer.className).toContain('rounded-none');

    const firstCategoryBtn = screen.getByTestId('style-category-basic');
    expect(firstCategoryBtn.className).toContain('rounded-none');
    expect(container.querySelector('.rounded-md')).toBeNull();
  });
});
