// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@publix/ui';
import { ColorRegistry, FontLoader, LayoutDocumentElement, type LayoutTextFrameElement } from 'layout-element';
import type { DocumentData } from 'layout-element/react';
import { LayoutEditor, type LayoutEditorHandle } from '../layout-editor';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { TextStyleCategoryEditor } from './text-style-category-editor';
import { TextStyleRibbonGroup } from '../ribbon/text-style-ribbon-group';
import { FeaturesProvider } from '../features/features-context';
import { DTP_PROFILE, NEWSPAPER_PROFILE, resolveFeatures } from '../features/features';
import { UnitProvider } from '../../contexts/unit-context';

afterEach(() => {
  cleanup();
});

describe('TextStyleCategoryEditor & TextStyleRibbonGroup listStyle controls', () => {
  it('hides list controls under NEWSPAPER_PROFILE and shows them under DTP_PROFILE', () => {
    const baseProps = {
      textStyle: {},
      paragraphStyle: {},
      fontOptions: [],
      colorOptions: [],
      onTextStyleChange: vi.fn(),
      onParagraphStyleChange: vi.fn(),
    };

    const { unmount } = render(
      <UnitProvider companyUid="test-company">
        <FeaturesProvider features={resolveFeatures(NEWSPAPER_PROFILE)}>
          <TextStyleCategoryEditor {...baseProps} />
        </FeaturesProvider>
      </UnitProvider>,
    );
    expect(screen.queryByTestId('style-category-list')).toBeNull();
    unmount();

    render(
      <UnitProvider companyUid="test-company">
        <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
          <TextStyleCategoryEditor {...baseProps} initialCategory="list" />
        </FeaturesProvider>
      </UnitProvider>,
    );
    expect(screen.getByTestId('style-category-list')).toBeTruthy();
  });

  it('toggles hierarchical numbering and increments list level', () => {
    const onParagraphStyleChange = vi.fn();
    render(
      <UnitProvider companyUid="test-company">
        <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
          <TextStyleCategoryEditor
            textStyle={{}}
            paragraphStyle={{ listStyle: { type: 'decimal', level: 0, hierarchical: false } }}
            fontOptions={[]}
            colorOptions={[]}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={onParagraphStyleChange}
            initialCategory="list"
          />
        </FeaturesProvider>
      </UnitProvider>,
    );

    fireEvent.click(screen.getByText('단일 번호'));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'decimal', level: 0, hierarchical: true },
    });

    fireEvent.click(screen.getByLabelText('목록 단계 증가'));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'decimal', level: 1, hierarchical: false },
    });
  });

  it('updates bulletChar, indentMm, and gapMm in TextStyleCategoryEditor', () => {
    const onParagraphStyleChange = vi.fn();
    render(
      <UnitProvider companyUid="test-company">
        <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
          <TextStyleCategoryEditor
            textStyle={{}}
            paragraphStyle={{ listStyle: { type: 'bullet', level: 0 } }}
            fontOptions={[]}
            colorOptions={[]}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={onParagraphStyleChange}
            initialCategory="list"
          />
        </FeaturesProvider>
      </UnitProvider>,
    );

    fireEvent.change(screen.getByLabelText('기호 문자'), { target: { value: '▪' } });
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'bullet', level: 0, bulletChar: '▪' },
    });

    fireEvent.change(screen.getByLabelText('목록 폭'), { target: { value: '8' } });
    fireEvent.blur(screen.getByLabelText('목록 폭'));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'bullet', level: 0, indentMm: 8 },
    });

    fireEvent.change(screen.getByLabelText('마커 간격'), { target: { value: '3' } });
    fireEvent.blur(screen.getByLabelText('마커 간격'));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'bullet', level: 0, gapMm: 3 },
    });
  });

  it('renders list buttons in TextStyleRibbonGroup under DTP_PROFILE and hides them under NEWSPAPER_PROFILE', () => {
    const onParagraphStyleChange = vi.fn();
    const baseRibbonProps = {
      textStyle: {},
      paragraphStyle: {},
      textFrameFrameCount: 1,
      selectionKey: 'frame-1',
      fontOptions: [],
      colorOptions: [],
      styleOptions: [],
      styleName: null,
      styleNameMixed: false,
      styleNameOverride: false,
      characterStyleOptions: [],
      characterStyleName: undefined,
      characterStyleNameMixed: false,
      characterStyleNameOverride: false,
      characterStyleDisabled: false,
      onTextStyleChange: vi.fn(),
      onParagraphStyleChange,
      onStyleNameChange: vi.fn(),
      onCharacterStyleNameChange: vi.fn(),
    };

    const { unmount } = render(
      <TooltipProvider>
        <UnitProvider companyUid="test-company">
          <FeaturesProvider features={resolveFeatures(NEWSPAPER_PROFILE)}>
            <TextStyleRibbonGroup {...baseRibbonProps} />
          </FeaturesProvider>
        </UnitProvider>
      </TooltipProvider>,
    );
    expect(screen.queryByLabelText('글머리 기호')).toBeNull();
    expect(screen.queryByLabelText('번호 매기기')).toBeNull();
    unmount();

    render(
      <TooltipProvider>
        <UnitProvider companyUid="test-company">
          <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
            <TextStyleRibbonGroup {...baseRibbonProps} />
          </FeaturesProvider>
        </UnitProvider>
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByLabelText('글머리 기호'));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({ listStyle: { type: 'bullet' } });

    fireEvent.click(screen.getByLabelText('번호 매기기'));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({ listStyle: { type: 'decimal' } });
  });

  it('prefers onIndentList callback in TextStyleRibbonGroup and falls back to onParagraphStyleChange when false', () => {
    const onParagraphStyleChange = vi.fn();
    const onIndentList = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    render(
      <TooltipProvider>
        <UnitProvider companyUid="test-company">
          <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
            <TextStyleRibbonGroup
              textStyle={{}}
              paragraphStyle={{ listStyle: { type: 'decimal', level: 1 } }}
              textFrameFrameCount={1}
              selectionKey="frame-1"
              fontOptions={[]}
              colorOptions={[]}
              styleOptions={[]}
              styleName={null}
              styleNameMixed={false}
              styleNameOverride={false}
              characterStyleOptions={[]}
              characterStyleName={undefined}
              characterStyleNameMixed={false}
              characterStyleNameOverride={false}
              characterStyleDisabled={false}
              onTextStyleChange={vi.fn()}
              onParagraphStyleChange={onParagraphStyleChange}
              onStyleNameChange={vi.fn()}
              onCharacterStyleNameChange={vi.fn()}
              onIndentList={onIndentList}
            />
          </FeaturesProvider>
        </UnitProvider>
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByLabelText('목록 수준 증가'));
    expect(onIndentList).toHaveBeenCalledWith(1);
    expect(onParagraphStyleChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('목록 수준 감소'));
    expect(onIndentList).toHaveBeenCalledWith(-1);
    expect(onParagraphStyleChange).toHaveBeenCalledWith({ listStyle: { type: 'decimal', level: 0 } });
  });

  it('updates format and markerStyle.fontWeight in TextStyleCategoryEditor', () => {
    const onParagraphStyleChange = vi.fn();
    render(
      <UnitProvider companyUid="test-company">
        <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
          <TextStyleCategoryEditor
            textStyle={{}}
            paragraphStyle={{ listStyle: { type: 'decimal', level: 0 } }}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={onParagraphStyleChange}
            fontOptions={[]}
            colorOptions={[{ name: 'red', cyan: 0, magenta: 255, yellow: 255, black: 0 }]}
            initialCategory="list"
          />
        </FeaturesProvider>
      </UnitProvider>,
    );

    fireEvent.change(screen.getByLabelText('번호 포맷'), { target: { value: '({n})' } });
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'decimal', level: 0, format: '({n})' },
    });

    fireEvent.click(screen.getByRole('button', { name: '보통' }));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'decimal', level: 0, markerStyle: { fontWeight: 700 } },
    });
  });

  it('changes list type, hierarchical mode, startAt, and clears list via TextStyleRibbonGroup dropdown', async () => {
    const onParagraphStyleChange = vi.fn();
    render(
      <TooltipProvider>
        <UnitProvider companyUid="test-company">
          <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
            <TextStyleRibbonGroup
              textStyle={{}}
              paragraphStyle={{ listStyle: { type: 'decimal', level: 0 } }}
              textFrameFrameCount={1}
              selectionKey="frame-1"
              fontOptions={[]}
              colorOptions={[]}
              styleOptions={[]}
              styleName={null}
              styleNameMixed={false}
              styleNameOverride={false}
              characterStyleOptions={[]}
              characterStyleName={undefined}
              characterStyleNameMixed={false}
              characterStyleNameOverride={false}
              characterStyleDisabled={false}
              onTextStyleChange={vi.fn()}
              onParagraphStyleChange={onParagraphStyleChange}
              onStyleNameChange={vi.fn()}
              onCharacterStyleNameChange={vi.fn()}
            />
          </FeaturesProvider>
        </UnitProvider>
      </TooltipProvider>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('목록 유형 옵션'));
    await waitFor(() => expect(screen.getByText('a. 영문 소문자')).toBeTruthy());
    fireEvent.click(screen.getByText('a. 영문 소문자'));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'lower-alpha', level: 0 },
    });

    await user.click(screen.getByLabelText('목록 유형 옵션'));
    await waitFor(() => expect(screen.getByText('계층형 번호 (1.1.)')).toBeTruthy());
    fireEvent.click(screen.getByText('계층형 번호 (1.1.)'));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'decimal', level: 0, hierarchical: true },
    });

    await user.click(screen.getByLabelText('목록 유형 옵션'));
    const startAtInput = await screen.findByLabelText('리본 시작 번호');
    fireEvent.change(startAtInput, { target: { value: '4' } });
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'decimal', level: 0, startAt: 4 },
    });

    fireEvent.click(screen.getByText('목록 해제'));
    expect(onParagraphStyleChange).toHaveBeenCalledWith({ listStyle: { type: 'none' } });
  });

  it('emits { type: "none" } instead of undefined when clearing active list via TextStyleRibbonGroup toggles or TextStyleCategoryEditor', async () => {
    const onPanelChange = vi.fn();
    const { unmount } = render(
      <UnitProvider companyUid="test-company">
        <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
          <TextStyleCategoryEditor
            textStyle={{}}
            paragraphStyle={{ listStyle: { type: 'bullet', level: 0 } }}
            fontOptions={[]}
            colorOptions={[]}
            onTextStyleChange={vi.fn()}
            onParagraphStyleChange={onPanelChange}
            initialCategory="list"
          />
        </FeaturesProvider>
      </UnitProvider>,
    );

    const listTypeTrigger = screen.getByLabelText('목록');
    await userEvent.click(listTypeTrigger);
    await userEvent.click(await screen.findByRole('option', { name: '없음' }));
    expect(onPanelChange).toHaveBeenCalledWith({ listStyle: { type: 'none' } });
    unmount();

    const onRibbonChange = vi.fn();
    render(
      <TooltipProvider>
        <UnitProvider companyUid="test-company">
          <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
            <TextStyleRibbonGroup
              textStyle={{}}
              paragraphStyle={{ listStyle: { type: 'bullet', level: 0 } }}
              textFrameFrameCount={1}
              selectionKey="frame-1"
              fontOptions={[]}
              colorOptions={[]}
              styleOptions={[]}
              styleName={null}
              styleNameMixed={false}
              styleNameOverride={false}
              characterStyleOptions={[]}
              characterStyleName={undefined}
              characterStyleNameMixed={false}
              characterStyleNameOverride={false}
              characterStyleDisabled={false}
              onTextStyleChange={vi.fn()}
              onParagraphStyleChange={onRibbonChange}
              onStyleNameChange={vi.fn()}
              onCharacterStyleNameChange={vi.fn()}
            />
          </FeaturesProvider>
        </UnitProvider>
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByLabelText('글머리 기호'));
    expect(onRibbonChange).toHaveBeenCalledWith({ listStyle: { type: 'none' } });
  });
});

describe('LayoutEditor listStyle Undo/Redo integration', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it('reverts indentList and empty-line Enter list exit with Ctrl+Z and reapplies with Ctrl+Shift+Z', async () => {
    const fl = FontLoader.getInstance();
    vi.spyOn(fl, 'ready', 'get').mockReturnValue(true);
    vi.spyOn(fl, 'init').mockResolvedValue([]);
    vi.spyOn(fl, 'getParsedFont').mockReturnValue(null);
    vi.spyOn(fl, 'getFontFamily').mockReturnValue('sans-serif');
    const cr = ColorRegistry.getInstance();
    vi.spyOn(cr, 'ready', 'get').mockReturnValue(true);
    vi.spyOn(cr, 'init').mockResolvedValue([]);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    globalThis.IntersectionObserver = class {
      readonly root = null;
      readonly rootMargin = '';
      readonly thresholds: ReadonlyArray<number> = [];
      observe = (): void => { };
      unobserve = (): void => { };
      disconnect = (): void => { };
      takeRecords = (): IntersectionObserverEntry[] => [];
    } as unknown as typeof IntersectionObserver;
    globalThis.ResizeObserver = class {
      observe = (): void => { };
      unobserve = (): void => { };
      disconnect = (): void => { };
    } as unknown as typeof ResizeObserver;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 400, 600));
    EditorResourceRegistry.register({
      loadFonts: async () => [],
      loadColors: async () => [],
      loadStylePresets: async () => [],
      loadUnitConfig: async () => undefined,
    });

    const initialDoc: DocumentData = {
      width: 120,
      height: 120,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      pages: [
        {
          id: 'p1',
          width: 120,
          height: 120,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
          children: [
            {
              type: 'frame',
              id: 'f1',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 60,
              children: {
                type: 'text-frame',
                id: 'tf1',
                content: '항목1\n',
                paragraphs: [
                  { paragraphStyle: { textAlign: 'left', listStyle: { type: 'decimal', level: 0 } } },
                  { paragraphStyle: { textAlign: 'left', listStyle: { type: 'decimal', level: 0 } } },
                ],
              },
            },
          ],
        },
      ],
    };

    const editorRef = React.createRef<LayoutEditorHandle>();
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor ref={editorRef} initialPageData={initialDoc} webMcpEnabled={false} />
      </UnitProvider>,
    );

    const docEl = await waitFor(() => {
      const el = container.querySelector<LayoutDocumentElement>('x-layout-document');
      expect(el).toBeTruthy();
      return el!;
    }, { timeout: 15000 });
    const tfEl = await waitFor(() => {
      const el = docEl.querySelector<LayoutTextFrameElement>('#tf1');
      expect(el?.model).toBeTruthy();
      return el!;
    }, { timeout: 15000 });

    const manager = docEl.editManager!;
    manager.focusTextFrame(tfEl, { cursorOffset: 4 });
    const controller = manager.focusedController!;
    controller.setCursor({ textOffset: 4 });

    const getSecondBlockListStyle = () => {
      const pageData = editorRef.current?.getPageData();
      const f1 = pageData?.pages?.[0]?.children?.[0];
      const tf = f1 && 'children' in f1 && !Array.isArray(f1.children) ? f1.children : undefined;
      return tf && 'paragraphs' in tf ? tf.paragraphs?.[1]?.paragraphStyle?.listStyle : undefined;
    };

    // 1. indentList(1) → Ctrl+Z로 원복 → Ctrl+Shift+Z로 재적용
    expect(manager.indentList(1)).toBe(true);
    expect(tfEl.model!.paragraphs?.[1]?.paragraphStyle?.listStyle?.level).toBe(1);

    await act(async () => {
      fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await waitFor(() => {
      expect(getSecondBlockListStyle()?.level).toBe(0);
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Z', ctrlKey: true, shiftKey: true });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await waitFor(() => {
      expect(getSecondBlockListStyle()?.level).toBe(1);
    });

    // 2. 빈 줄 Enter 목록 탈출 → Ctrl+Z로 단일 Undo 스텝 복원
    const currentTfEl = docEl.querySelector<LayoutTextFrameElement>('#tf1')!;
    manager.focusTextFrame(currentTfEl, { cursorOffset: 4 });
    const currentController = manager.focusedController!;
    currentController.setCursor({ textOffset: 4 });
    const ta = (currentController as unknown as { _textarea: HTMLTextAreaElement })._textarea;
    fireEvent.keyDown(ta, { key: 'Enter', bubbles: true, cancelable: true });
    expect(currentTfEl.model!.paragraphs?.[1]?.paragraphStyle?.listStyle).toBeUndefined();

    await act(async () => {
      fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await waitFor(() => {
      expect(getSecondBlockListStyle()?.level).toBe(1);
    });
  });
});
