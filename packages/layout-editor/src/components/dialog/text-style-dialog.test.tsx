// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UnitProvider } from '../../contexts/unit-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { TextStyleDialog } from './text-style-dialog';

afterEach(() => {
  cleanup();
});

describe('TextStyleDialog', () => {
  it('명명 스타일을 표시하고 변경된 텍스트 속성만 delta patch로 전송한다', () => {
    const onTextStyleChange = vi.fn();
    const onParagraphStyleChange = vi.fn();
    const onStyleNameChange = vi.fn();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <TextStyleDialog
            open={true}
            onOpenChange={vi.fn()}
            selectionKey="sel-1"
            textStyle={{ fontSize: 4, outline: 0.02 }}
            paragraphStyle={{}}
            onTextStyleChange={onTextStyleChange}
            onParagraphStyleChange={onParagraphStyleChange}
            textFrameFrameCount={1}
            styleName="Body"
            styleOptions={[{ value: 'Body', label: 'Body' }, { value: 'Heading', label: 'Heading' }]}
            onStyleNameChange={onStyleNameChange}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByText('Body')).toBeTruthy();

    fireEvent.click(screen.getByTestId('style-category-decoration'));
    const outlineInput = screen.getByLabelText('외곽선') as HTMLInputElement;
    fireEvent.change(outlineInput, { target: { value: '0.05' } });
    fireEvent.blur(outlineInput);

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onTextStyleChange).toHaveBeenCalledWith({ outline: 0.05 });
    expect(onParagraphStyleChange).not.toHaveBeenCalled();
  });

  it('다중 선택(allowUnset)에서 카테고리 초기화 시 fontSize 등 타이핑 필드도 undefined로 초기화된다', () => {
    const onTextStyleChange = vi.fn();

    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <TextStyleDialog
            open={true}
            onOpenChange={vi.fn()}
            selectionKey="sel-multi"
            textStyle={{ fontSize: 6, color: 'black' }}
            paragraphStyle={{}}
            onTextStyleChange={onTextStyleChange}
            onParagraphStyleChange={vi.fn()}
            textFrameFrameCount={2}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    fireEvent.click(screen.getByTestId('reset-category-basic'));
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(onTextStyleChange).toHaveBeenCalledWith(
      expect.objectContaining({ fontSize: undefined, color: undefined }),
    );
  });

  it('문자 스타일 선택기(characterStyleName)가 텍스트 선택 활성 시 렌더링된다', () => {
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <TextStyleDialog
            open={true}
            onOpenChange={vi.fn()}
            selectionKey="sel-char"
            textStyle={{ fontSize: 4 }}
            paragraphStyle={{}}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={vi.fn()}
            textFrameFrameCount={1}
            styleName="Body"
            styleOptions={[{ value: 'Body', label: 'Body' }]}
            onStyleNameChange={vi.fn()}
            characterStyleName="Accent"
            characterStyleDisabled={false}
            characterStyleOptions={[{ value: 'Accent', label: 'Accent' }]}
            onCharacterStyleNameChange={vi.fn()}
          />
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByText('Body')).toBeTruthy();
    expect(screen.getByText('Accent')).toBeTruthy();
  });
});
