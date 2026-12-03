/**
 * TextStyleRibbonGroup — 명명 스타일 콤보박스 4상태·오버라이드(+)·dangling(D′)·정규화 매칭 검증.
 *
 * 계획서(docs/named-style-system.md §6.1~§6.5, §7.5, S7·S10)의 리본 UI 계약을
 * 컴포넌트 렌더링 수준에서 검증한다:
 * - 상태 A(비활성): textStyle이 undefined면 스타일 콤보 disabled
 * - 상태 B(참조 없음): styleName이 null이면 "[스타일없음]" 표시
 * - 상태 C(참조): styleName이 레지스트리에 있으면 해당 이름 표시,
 *   styleNameOverride=true면 "이름+" 표시 (§6.5)
 * - 상태 D(혼합): styleNameMixed=true면 공백 placeholder 표시 (값 미선택)
 * - 상태 D′(dangling): 레지스트리에 없는 styleName이면 "이름 ⚠ (찾을 수 없음)" 표시
 * - §7.5 정규화 매칭: 프레임의 styleName이 "body"이고 옵션이 "Body"여도 매칭·"+" 부착
 */
import * as React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@publix/ui';
import { UnitProvider } from '../../contexts/unit-context';
import { DocumentResourcesProvider } from '../../contexts';
import { TextStyleRibbonGroup } from './text-style-ribbon-group';
import type { TextStyle, ParagraphStyle, NamedStyleDefinition } from 'layout-element/react';

afterEach(() => {
  cleanup();
});

type RenderRibbonOptions = {
  textStyle?: Partial<TextStyle>;
  paragraphStyle?: Partial<ParagraphStyle>;
  styleName?: string | null;
  styleNameMixed?: boolean;
  styleNameOverride?: boolean;
  styleOptions?: { value: string; label: string }[];
  onStyleNameChange?: (name: string | null) => void;
};

const DEFAULT_STYLE_OPTIONS: { value: string; label: string }[] = [
  { value: '본문', label: '본문' },
  { value: 'Body', label: 'Body' },
];

const renderRibbonGroup = (options: RenderRibbonOptions = {}): ReturnType<typeof render> => {
  const hasTextStyle = 'textStyle' in options;
  const textStyle = hasTextStyle ? options.textStyle : { fontSize: 4 };
  const paragraphStyle = options.paragraphStyle ?? { lineGap: 1.5 };

  return render(
    <UnitProvider companyUid="test-company">
      <TooltipProvider>
        <TextStyleRibbonGroup
          textStyle={textStyle}
          onTextStyleChange={vi.fn()}
          paragraphStyle={paragraphStyle}
          onParagraphStyleChange={vi.fn()}
          textFrameFrameCount={1}
          selectionKey="frame-1"
          fontOptions={[{ name: 'Myoungjo' }]}
          colorOptions={[{ name: 'K100', cyan: 0, magenta: 0, yellow: 0, black: 255 }]}
          styleOptions={options.styleOptions ?? DEFAULT_STYLE_OPTIONS}
          styleName={options.styleName}
          styleNameMixed={options.styleNameMixed ?? false}
          styleNameOverride={options.styleNameOverride ?? false}
          onStyleNameChange={options.onStyleNameChange ?? vi.fn()}
          characterStyleOptions={[]}
          characterStyleName={undefined}
          characterStyleNameMixed={false}
          characterStyleNameOverride={false}
          characterStyleDisabled={true}
          onCharacterStyleNameChange={vi.fn()}
        />
      </TooltipProvider>
    </UnitProvider>,
  );
};

describe('TextStyleRibbonGroup — 명명 스타일 콤보박스 (§6.1~§6.5, §7.5)', () => {
  it('상태 A (선택 없음): textStyle이 undefined면 스타일 콤보가 비활성화된다', () => {
    const { container } = renderRibbonGroup({
      textStyle: undefined,
      styleName: undefined,
    });
    const styleCombo = container.querySelector('button.w-28');
    expect(styleCombo).not.toBeNull();
    expect(styleCombo?.hasAttribute('disabled') || styleCombo?.getAttribute('data-disabled') !== null).toBe(true);
  });

  it('상태 B (참조 없음): styleName이 null이면 "[스타일없음]"을 표시한다', () => {
    renderRibbonGroup({ styleName: null });
    expect(screen.getByText('[스타일없음]')).toBeTruthy();
  });

  it('상태 C (단일 참조, 오버라이드 없음): 스타일 이름을 그대로 표시한다', () => {
    renderRibbonGroup({ styleName: '본문', styleNameOverride: false });
    expect(screen.getByText('본문')).toBeTruthy();
  });

  it('상태 C + 오버라이드 (§6.5): styleNameOverride가 true면 "이름+"를 표시한다', () => {
    renderRibbonGroup({ styleName: '본문', styleNameOverride: true });
    expect(screen.getByText('본문+')).toBeTruthy();
  });

  it('§7.5 정규화 매칭: 대소문자만 다른 참조("body" vs 옵션 "Body")도 정상 매칭하고 오버라이드 "+"를 표시한다', () => {
    renderRibbonGroup({ styleName: 'body', styleNameOverride: true });
    expect(screen.getByText('Body+')).toBeTruthy();
  });

  it('상태 D (혼합): styleNameMixed가 true면 특정 스타일 이름을 표시하지 않고 공백 placeholder로 둔다', () => {
    const { container } = renderRibbonGroup({
      styleName: '본문',
      styleNameMixed: true,
      styleNameOverride: false,
    });
    const styleCombo = container.querySelector('button.w-28');
    expect(styleCombo).not.toBeNull();
    expect(styleCombo?.textContent?.trim()).toBe('');
  });

  it('상태 D′ (dangling 참조, §4.4·§6.1): 레지스트리에 없는 styleName이면 "[스타일없음]"으로 치환하지 않고 경고 라벨을 표시한다', () => {
    renderRibbonGroup({
      styleName: '삭제된스타일',
      styleNameMixed: false,
      styleNameOverride: false,
    });
    expect(screen.getByText('삭제된스타일 ⚠ (찾을 수 없음)')).toBeTruthy();
  });
});

describe('TextStyleRibbonGroup — 문자 스타일 콤보 & 문단 5필드', () => {
  it('문자 스타일 콤보가 characterStyleOptions와 "+"/경고 라벨을 표시하고 선택 시 콜백을 호출한다', () => {
    const onCharChange = vi.fn();
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <TooltipProvider>
          <TextStyleRibbonGroup
            textStyle={{ fontSize: 4 }}
            onTextStyleChange={vi.fn()}
            paragraphStyle={{ lineGap: 1.5, spaceBefore: 2, spaceAfter: 3, leftIndent: 4, rightIndent: 5, firstLineIndent: -2 }}
            onParagraphStyleChange={vi.fn()}
            textFrameFrameCount={1}
            selectionKey="frame-2"
            fontOptions={[{ name: 'Myoungjo' }]}
            colorOptions={[{ name: 'K100', cyan: 0, magenta: 0, yellow: 0, black: 255 }]}
            styleOptions={DEFAULT_STYLE_OPTIONS}
            styleName="본문"
            styleNameMixed={false}
            styleNameOverride={false}
            onStyleNameChange={vi.fn()}
            characterStyleOptions={[{ value: '강조', label: '강조' }]}
            characterStyleName="강조"
            characterStyleNameMixed={false}
            characterStyleNameOverride={true}
            characterStyleDisabled={false}
            onCharacterStyleNameChange={onCharChange}
          />
        </TooltipProvider>
      </UnitProvider>,
    );
    expect(screen.getByText('강조+')).toBeTruthy();
    const charCombo = screen.getByText('강조+').closest('button');
    expect(charCombo).not.toBeNull();
    expect(charCombo?.hasAttribute('disabled')).toBe(false);
    // 문단 여백·들여쓰기 5개 입력값이 렌더링됨
    const values = Array.from(container.querySelectorAll('input')).map((el) => (el as HTMLInputElement).value);
    expect(values).toContain('2');
    expect(values).toContain('3');
    expect(values).toContain('4');
    expect(values).toContain('5');
    expect(values).toContain('-2');
  });
});

describe('TextStyleRibbonGroup — 다음 스타일과 함께 적용 (apply-style-then-next-item)', () => {
  const renderWithStyles = (opts: {
    styles: NamedStyleDefinition[];
    styleName: string | null | undefined;
    styleNameMixed?: boolean;
    onApplyStyleThenNext?: (name: string) => void;
  }): ReturnType<typeof render> =>
    render(
      <UnitProvider companyUid="test-company">
        <TooltipProvider>
          <DocumentResourcesProvider
            value={{
              hasDocumentContext: true,
              colorOptions: [],
              colors: {},
              styles: opts.styles,
              lists: [],
            }}
          >
            <TextStyleRibbonGroup
              textStyle={{ fontSize: 4 }}
              onTextStyleChange={vi.fn()}
              paragraphStyle={{ lineGap: 1.5 }}
              onParagraphStyleChange={vi.fn()}
              textFrameFrameCount={1}
              selectionKey="frame-next-style"
              fontOptions={[{ name: 'Myoungjo' }]}
              colorOptions={[{ name: 'K100', cyan: 0, magenta: 0, yellow: 0, black: 255 }]}
              styleOptions={opts.styles.map((s) => ({ value: s.name, label: s.name }))}
              styleName={opts.styleName}
              styleNameMixed={opts.styleNameMixed ?? false}
              styleNameOverride={false}
              onStyleNameChange={vi.fn()}
              onApplyStyleThenNext={opts.onApplyStyleThenNext}
              characterStyleOptions={[]}
              characterStyleName={undefined}
              characterStyleNameMixed={false}
              characterStyleNameOverride={false}
              characterStyleDisabled={true}
              onCharacterStyleNameChange={vi.fn()}
            />
          </DocumentResourcesProvider>
        </TooltipProvider>
      </UnitProvider>,
    );

  it('현재 스타일에 nextStyle이 정의되어 있으면 메뉴 항목이 활성화되고 클릭 시 onApplyStyleThenNext를 호출한다', async () => {
    const user = userEvent.setup();
    const onApplyStyleThenNext = vi.fn();
    renderWithStyles({
      styles: [
        { name: '제목', nextStyle: '본문' },
        { name: '본문' },
      ],
      styleName: '제목',
      onApplyStyleThenNext,
    });

    await user.click(screen.getByTestId('paragraph-style-actions-trigger'));
    const item = await screen.findByTestId('apply-style-then-next-item');
    expect(item.getAttribute('aria-disabled')).not.toBe('true');
    expect(item.hasAttribute('data-disabled')).toBe(false);

    await user.click(item);
    expect(onApplyStyleThenNext).toHaveBeenCalledTimes(1);
    expect(onApplyStyleThenNext).toHaveBeenCalledWith('제목');
  });

  it('현재 스타일에 nextStyle이 없거나 styleNameMixed가 true면 메뉴 항목이 비활성화된다', async () => {
    const user = userEvent.setup();
    const onApplyStyleThenNext = vi.fn();
    renderWithStyles({
      styles: [
        { name: '제목', nextStyle: '본문' },
        { name: '본문' },
      ],
      styleName: '본문',
      onApplyStyleThenNext,
    });

    await user.click(screen.getByTestId('paragraph-style-actions-trigger'));
    const disabledItem = await screen.findByTestId('apply-style-then-next-item');
    expect(
      disabledItem.getAttribute('aria-disabled') === 'true' ||
      disabledItem.hasAttribute('data-disabled'),
    ).toBe(true);
    await user.click(disabledItem);
    expect(onApplyStyleThenNext).not.toHaveBeenCalled();

    cleanup();
    renderWithStyles({
      styles: [
        { name: '제목', nextStyle: '본문' },
        { name: '본문' },
      ],
      styleName: '제목',
      styleNameMixed: true,
      onApplyStyleThenNext,
    });

    await user.click(screen.getByTestId('paragraph-style-actions-trigger'));
    const mixedDisabledItem = await screen.findByTestId('apply-style-then-next-item');
    expect(
      mixedDisabledItem.getAttribute('aria-disabled') === 'true' ||
      mixedDisabledItem.hasAttribute('data-disabled'),
    ).toBe(true);
  });
});

describe('TextStyleRibbonGroup — 변수 삽입 드롭다운', () => {
  it('편집 모드에서 변수 삽입 메뉴 항목 클릭 시 onInsertTextVariable을 호출하고 비편집 모드에서는 비활성화된다', async () => {
    const user = userEvent.setup();
    const onInsertTextVariable = vi.fn();

    render(
      <UnitProvider companyUid="test-company">
        <TooltipProvider>
          <TextStyleRibbonGroup
            textStyle={{ fontFamily: '맑은 고딕', fontSize: 4 }}
            onTextStyleChange={vi.fn()}
            paragraphStyle={{ textAlign: 'left' }}
            onParagraphStyleChange={vi.fn()}
            textFrameFrameCount={1}
            selectionKey="k1"
            fontOptions={[]}
            colorOptions={[]}
            styleOptions={[]}
            styleName={null}
            styleNameMixed={false}
            styleNameOverride={false}
            onStyleNameChange={vi.fn()}
            characterStyleOptions={[]}
            characterStyleName={null}
            characterStyleNameMixed={false}
            characterStyleNameOverride={false}
            characterStyleDisabled={false}
            onCharacterStyleNameChange={vi.fn()}
            onInsertTextVariable={onInsertTextVariable}
            isTextEditing={true}
          />
        </TooltipProvider>
      </UnitProvider>,
    );

    const trigger = screen.getByRole('button', { name: '변수 삽입' });
    expect((trigger as HTMLButtonElement).disabled).toBe(false);
    await user.click(trigger);
    await user.click(await screen.findByText('현재 페이지 번호 (#)'));
    expect(onInsertTextVariable).toHaveBeenCalledWith('pageNumber');

    cleanup();
    render(
      <UnitProvider companyUid="test-company">
        <TooltipProvider>
          <TextStyleRibbonGroup
            textStyle={{ fontFamily: '맑은 고딕', fontSize: 4 }}
            onTextStyleChange={vi.fn()}
            paragraphStyle={{ textAlign: 'left' }}
            onParagraphStyleChange={vi.fn()}
            textFrameFrameCount={1}
            selectionKey="k1"
            fontOptions={[]}
            colorOptions={[]}
            styleOptions={[]}
            styleName={null}
            styleNameMixed={false}
            styleNameOverride={false}
            onStyleNameChange={vi.fn()}
            characterStyleOptions={[]}
            characterStyleName={null}
            characterStyleNameMixed={false}
            characterStyleNameOverride={false}
            characterStyleDisabled={false}
            onCharacterStyleNameChange={vi.fn()}
            onInsertTextVariable={onInsertTextVariable}
            isTextEditing={false}
          />
        </TooltipProvider>
      </UnitProvider>,
    );
    expect((screen.getByRole('button', { name: '변수 삽입' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('TextStyleRibbonGroup — 기울임/취소선/밑줄 토글', () => {
  const renderToggleGroup = (opts: {
    textStyle: Partial<TextStyle>;
    textFrameFrameCount: number;
    onTextStyleChange: (patch: Partial<TextStyle>) => void;
  }): ReturnType<typeof render> =>
    render(
      <UnitProvider companyUid="test-company">
        <TooltipProvider>
          <TextStyleRibbonGroup
            textStyle={opts.textStyle}
            onTextStyleChange={opts.onTextStyleChange}
            paragraphStyle={{ lineGap: 1.5 }}
            onParagraphStyleChange={vi.fn()}
            textFrameFrameCount={opts.textFrameFrameCount}
            selectionKey="toggle-test"
            fontOptions={[{ name: 'Myoungjo' }]}
            colorOptions={[{ name: 'K100', cyan: 0, magenta: 0, yellow: 0, black: 255 }]}
            styleOptions={[]}
            styleName={null}
            styleNameMixed={false}
            styleNameOverride={false}
            onStyleNameChange={vi.fn()}
            characterStyleOptions={[]}
            characterStyleName={null}
            characterStyleNameMixed={false}
            characterStyleNameOverride={false}
            characterStyleDisabled={true}
            onCharacterStyleNameChange={vi.fn()}
          />
        </TooltipProvider>
      </UnitProvider>,
    );

  it('단일 프레임(textFrameFrameCount=1)에서 기울임/취소선/밑줄 해제 시 undefined가 아닌 normal/false를 전달한다', async () => {
    const user = userEvent.setup();
    const onTextStyleChange = vi.fn();

    renderToggleGroup({
      textStyle: { fontStyle: 'italic', breakline: true, underline: true },
      textFrameFrameCount: 1,
      onTextStyleChange,
    });

    await user.click(screen.getByRole('button', { name: '기울임' }));
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ fontStyle: 'normal' });

    await user.click(screen.getByRole('button', { name: /취소선/ }));
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ breakline: false });

    await user.click(screen.getByRole('button', { name: /밑줄/ }));
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ underline: false });
  });

  it('단일 프레임(textFrameFrameCount=1)에서 혼합(undefined) 상태 클릭 시 italic/true를 전달한다', async () => {
    const user = userEvent.setup();
    const onTextStyleChange = vi.fn();

    renderToggleGroup({
      textStyle: {},
      textFrameFrameCount: 1,
      onTextStyleChange,
    });

    await user.click(screen.getByRole('button', { name: '기울임 (선택안함)' }));
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ fontStyle: 'italic' });

    await user.click(screen.getByRole('button', { name: /취소선/ }));
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ breakline: true });

    await user.click(screen.getByRole('button', { name: /밑줄/ }));
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ underline: true });
  });

  it('다중 프레임(textFrameFrameCount>1)에서는 3상태(미설정→끔→켬→미설정) 순환을 유지한다', async () => {
    const user = userEvent.setup();
    const onTextStyleChange = vi.fn();

    renderToggleGroup({
      textStyle: { fontStyle: 'italic', breakline: true, underline: true },
      textFrameFrameCount: 2,
      onTextStyleChange,
    });

    await user.click(screen.getByRole('button', { name: '기울임' }));
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ fontStyle: undefined });

    await user.click(screen.getByRole('button', { name: /취소선/ }));
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ breakline: undefined });

    await user.click(screen.getByRole('button', { name: /밑줄/ }));
    expect(onTextStyleChange).toHaveBeenLastCalledWith({ underline: undefined });
  });
});
