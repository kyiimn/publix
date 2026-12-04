// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UnitProvider } from '../../contexts/unit-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { PanelsStateProvider } from '../panel/panels-state-context';
import { TextStyleInspectorPane } from './text-style-inspector-pane';

afterEach(() => {
  cleanup();
});

const styleOptions = [{ value: 'Body', label: 'Body' }];
const charStyleOptions = [{ value: 'Accent', label: 'Accent' }];

describe('TextStyleInspectorPane', () => {
  it('선택이 없으면 안내 문구를 표시한다', () => {
    render(
      <FeaturesProvider features={resolveFeatures()}>
        <UnitProvider companyUid="test-company">
          <PanelsStateProvider panelStates={{}} onPanelStateChange={vi.fn()}>
            <TextStyleInspectorPane
              textStyle={undefined}
              paragraphStyle={undefined}
              onTextStyleChange={vi.fn()}
              onParagraphStyleChange={vi.fn()}
              textFrameFrameCount={0}
              styleOptions={styleOptions}
              styleName={undefined}
              styleNameMixed={false}
              styleNameOverride={false}
              onStyleNameChange={vi.fn()}
              characterStyleOptions={charStyleOptions}
              characterStyleName={undefined}
              characterStyleNameMixed={false}
              characterStyleNameOverride={false}
              characterStyleDisabled={true}
              onCharacterStyleNameChange={vi.fn()}
            />
          </PanelsStateProvider>
        </UnitProvider>
      </FeaturesProvider>,
    );

    expect(screen.getByText(/텍스트 프레임을 선택하거나/)).toBeTruthy();
  });

  it('오버라이드 존재 시 문단 Clear/Redefine 빠른 버튼과 고급 옵션 토글을 제공한다', () => {
    const onClear = vi.fn();
    const onRedefine = vi.fn();
    const Harness = (): React.ReactElement => {
      const [states, setStates] = React.useState<Record<string, unknown>>({});
      return (
        <FeaturesProvider features={resolveFeatures()}>
          <UnitProvider companyUid="test-company">
            <PanelsStateProvider
              panelStates={states}
              onPanelStateChange={(k, v) => setStates((prev) => ({ ...prev, [k]: v }))}
            >
              <TextStyleInspectorPane
                textStyle={{ fontSize: 4 }}
                paragraphStyle={{ textAlign: 'left' }}
                onTextStyleChange={vi.fn()}
                onParagraphStyleChange={vi.fn()}
                textFrameFrameCount={1}
                styleOptions={styleOptions}
                styleName="Body"
                styleNameMixed={false}
                styleNameOverride={true}
                onStyleNameChange={vi.fn()}
                characterStyleOptions={charStyleOptions}
                characterStyleName="Accent"
                characterStyleNameMixed={false}
                characterStyleNameOverride={false}
                characterStyleDisabled={false}
                onCharacterStyleNameChange={vi.fn()}
                onClearParagraphOverrides={onClear}
                onRedefineParagraphStyle={onRedefine}
              />
            </PanelsStateProvider>
          </UnitProvider>
        </FeaturesProvider>
      );
    };
    render(<Harness />);

    expect(screen.getByText('Body+')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('단락 오버라이드 지우기'));
    expect(onClear).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByLabelText('단락 스타일 재정의'));
    expect(onRedefine).toHaveBeenCalledTimes(1);

    expect(screen.queryByLabelText('자간')).toBeNull();
    fireEvent.click(screen.getByTestId('inspector-char-options-toggle'));
    expect(screen.getByLabelText('자간')).toBeTruthy();
  });
});
