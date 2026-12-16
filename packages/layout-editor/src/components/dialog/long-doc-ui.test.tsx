import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditManagerProvider } from '../../contexts';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { LongDocRibbonGroup } from '../ribbon/long-doc-ribbon-group';
import { CrossReferencesPane } from '../pane/cross-references-pane';
import { IndexPane } from '../pane/index-pane';
import { FootnoteOptionsDialog } from './footnote-options-dialog';
import { EndnoteOptionsDialog } from './endnote-options-dialog';
import { CrossRefFormatDialog } from './cross-ref-format-dialog';
import { resolvePlacedTargetFrameId } from './resolve-placed-target-frame';
import {
  DEFAULT_FOOTNOTE_OPTIONS,
  type DocumentData,
  type EditManager,
} from 'layout-element/react';

afterEach(() => {
  cleanup();
});

describe('Long-Document UI components', () => {
  it('renders LongDocRibbonGroup controls and respects feature flags', () => {
    const { rerender } = render(
      <FeaturesProvider features={resolveFeatures({ toc: true, crossReferences: true, index: true, footnotes: true })}>
        <LongDocRibbonGroup isTextEditing={true} />
      </FeaturesProvider>,
    );
    expect(screen.getByText('목차')).toBeDefined();
    expect(screen.getByText('상호 참조')).toBeDefined();
    expect(screen.getByText('색인')).toBeDefined();
    expect(screen.getByText('각주')).toBeDefined();
    expect(screen.getByText('미주')).toBeDefined();

    rerender(
      <FeaturesProvider features={resolveFeatures({ toc: true, crossReferences: true, index: true, footnotes: true })}>
        <LongDocRibbonGroup isTextEditing={true} noteFocused={true} />
      </FeaturesProvider>,
    );
    expect((screen.getByRole('button', { name: '각주' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '미주' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '상호 참조' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: '색인' }) as HTMLButtonElement).disabled).toBe(false);

    rerender(
      <FeaturesProvider features={resolveFeatures({ toc: false, crossReferences: false, index: false, footnotes: false })}>
        <LongDocRibbonGroup isTextEditing={true} />
      </FeaturesProvider>,
    );
    expect(screen.queryByText('목차')).toBeNull();
  });

  it('renders CrossReferencesPane and IndexPane empty/populated states cleanly', () => {
    render(
      <CrossReferencesPane
        pageData={{
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          textAnchors: [{ id: 'ta-1', name: '도입부' }],
          crossReferences: [],
          pages: [],
        }}
      />,
    );
    expect(screen.getByText('도입부')).toBeDefined();
    expect(screen.getByText('문서에 삽입된 상호 참조가 없습니다.')).toBeDefined();

    render(
      <IndexPane
        pageData={{
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          indexTopics: [{ id: 't-1', levels: ['과일', '사과'] }],
          indexMarkers: [{ id: 'm-1', topicId: 't-1', pageRangeType: 'currentPage' }],
          pages: [],
        }}
      />,
    );
    expect(screen.getByText('과일 › 사과')).toBeDefined();
  });

  it('lists endnotes in the options dialog and emits onEditEndnote on click', () => {
    const onEditEndnote = vi.fn();
    const withList = render(
      <EndnoteOptionsDialog
        open
        onOpenChange={vi.fn()}
        onEditEndnote={onEditEndnote}
        pageData={{
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          endnotes: [
            { id: 'en-1', content: '첫 미주' },
            { id: 'en-2', content: '두 번째 미주' },
          ],
          pages: [],
        }}
      />,
    );
    expect(screen.getAllByText('미주 목록').length).toBe(1);

    fireEvent.click(screen.getByText('두 번째 미주'));
    expect(onEditEndnote).toHaveBeenCalledWith('en-2');
    withList.unmount();

    // onEditEndnote가 없으면 목록 자체를 노출하지 않는다
    render(
      <EndnoteOptionsDialog
        open
        onOpenChange={vi.fn()}
        pageData={{
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          endnotes: [{ id: 'en-1', content: '첫 미주' }],
          pages: [],
        }}
      />,
    );
    expect(screen.queryByText('미주 목록')).toBeNull();
  });

  it('renders the endnote list in engine number order with engine reference markers, not row indexes', () => {
    // 레지스트리 순서와 번호(발생) 순서를 일부러 뒤집고 무번호 항목을 섞는다 — 정렬·말미 폴백을 한 번에 단정한다
    const getNoteReferenceNumbers = vi.fn(() => ({
      footnotes: new Map(),
      endnotes: new Map([
        ['en-1', { index: 4, formattedNumber: '라', referenceText: '라', noteText: '라', pageIndex: 0 }],
        ['en-2', { index: 3, formattedNumber: '다', referenceText: '다', noteText: '다', pageIndex: 0 }],
      ]),
      orderedFootnoteIds: [],
      orderedEndnoteIds: ['en-2', 'en-1'],
    }));
    const editManager = { getNoteReferenceNumbers } as unknown as EditManager;

    render(
      <EditManagerProvider editManager={editManager}>
        <EndnoteOptionsDialog
          open
          onOpenChange={vi.fn()}
          onEditEndnote={vi.fn()}
          pageData={{
            width: 100,
            height: 100,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            endnotes: [
              { id: 'en-1', content: '첫 미주' },
              { id: 'en-2', content: '두 번째 미주' },
              { id: 'en-0', content: '무번호 미주' },
            ],
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );

    // 마커는 엔진 참조 번호다 — 행 인덱스(1. / 2.)가 표기되지 않아야 한다 (번호 단일 소스)
    expect(screen.getByText('다')).toBeDefined();
    expect(screen.getByText('라')).toBeDefined();
    expect(screen.queryByText('1.')).toBeNull();
    expect(screen.queryByText('2.')).toBeNull();
    // 행 순서 = 엔진 번호 발생 순서(레지스트리 역순) — 무번호 행은 번호 부여 행들 뒤에 레지스트리 순으로 말미다
    const en1Row = screen.getByText('첫 미주');
    const en2Row = screen.getByText('두 번째 미주');
    const en0Row = screen.getByText('무번호 미주');
    expect(en2Row.compareDocumentPosition(en1Row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(en1Row.compareDocumentPosition(en0Row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });


  it('places the TOC only into an empty, story-unclaimed focused text frame', () => {
    const emptyTargetPage: DocumentData = {
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f-empty',
              position: 'absolute',
              left: 0,
              top: 0,
              width: 40,
              height: 20,
              children: { type: 'text-frame', id: 'tf-empty', content: ' ' },
            },
            {
              type: 'frame',
              id: 'f-body',
              position: 'absolute',
              left: 0,
              top: 40,
              width: 40,
              height: 20,
              children: { type: 'text-frame', id: 'tf-body', content: '본문 기사 내용' },
            },
          ],
        },
      ],
      stories: [{ id: 's-body', textFrameIds: ['tf-body'], content: '[본문 기사 내용]' }],
    };

    expect(resolvePlacedTargetFrameId(emptyTargetPage, 'tf-empty')).toBe('tf-empty');
    expect(resolvePlacedTargetFrameId(emptyTargetPage, 'tf-body')).toBeUndefined();
    expect(resolvePlacedTargetFrameId(emptyTargetPage, undefined)).toBeUndefined();
    expect(resolvePlacedTargetFrameId(undefined, 'tf-empty')).toBeUndefined();
  });

  it('FootnoteOptionsDialog에서 각주 본문 내어쓰기(hangingIndent) 토글이 초기값 반영·저장 페이로드로 전달된다', () => {
    const updateFootnoteOptions = vi.fn();
    const editManager = { updateFootnoteOptions } as unknown as EditManager;
    const onOpenChange = vi.fn();

    render(
      <EditManagerProvider editManager={editManager}>
        <FootnoteOptionsDialog
          open={true}
          onOpenChange={onOpenChange}
          pageData={{
            width: 100,
            height: 100,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            pages: [],
            footnoteOptions: {
              ...DEFAULT_FOOTNOTE_OPTIONS,
              hangingIndent: false,
            },
          }}
        />
      </EditManagerProvider>,
    );

    const checkbox = screen.getByRole('checkbox', { name: /각주 본문 내어쓰기/ });
    expect(checkbox.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(checkbox);
    expect(checkbox.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    expect(updateFootnoteOptions).toHaveBeenCalledTimes(1);
    expect(updateFootnoteOptions.mock.calls[0]?.[0]).toMatchObject({ hangingIndent: true });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('FootnoteOptionsDialog에서 최대 각주 영역 비율(maxAreaPercent)이 초기값 반영·저장 페이로드로 전달된다', () => {
    const updateFootnoteOptions = vi.fn();
    const editManager = { updateFootnoteOptions } as unknown as EditManager;

    render(
      <EditManagerProvider editManager={editManager}>
        <FootnoteOptionsDialog
          open
          onOpenChange={() => {}}
          pageData={{
            width: 210,
            height: 297,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            pages: [],
            footnoteOptions: {
              ...DEFAULT_FOOTNOTE_OPTIONS,
              maxAreaPercent: 40,
            },
          }}
        />
      </EditManagerProvider>,
    );

    const input = document.getElementById('fn-max-area-percent') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    if (!input) return;
    expect(input.value).toBe('40');
    fireEvent.change(input, { target: { value: '25' } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole('button', { name: '적용' }));

    expect(updateFootnoteOptions).toHaveBeenCalledTimes(1);
    expect(updateFootnoteOptions.mock.calls[0]?.[0]).toMatchObject({ maxAreaPercent: 25 });
  });

  it('CrossRefFormatDialog allows adding fixed text ("고정 텍스트") blocks without sticky Select value', () => {
    const upsertCrossReferenceFormat = vi.fn().mockReturnValue(true);
    const editManager = { upsertCrossReferenceFormat } as unknown as EditManager;
    render(
      <EditManagerProvider editManager={editManager}>
        <CrossRefFormatDialog
          open
          onOpenChange={() => {}}
          pageData={{
            width: 210,
            height: 297,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );

    const nameInput = screen.getAllByRole('textbox')[0];
    if (!nameInput) throw new Error('name input missing');
    fireEvent.change(nameInput, { target: { value: '내 고정 형식' } });
    const trigger = screen.getAllByRole('combobox')[0];
    if (!trigger) throw new Error('combobox trigger missing');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: '고정 텍스트' }));
    fireEvent.click(screen.getByRole('button', { name: '새 형식 저장' }));
    expect(upsertCrossReferenceFormat).toHaveBeenCalledTimes(1);
    const saved = upsertCrossReferenceFormat.mock.calls[0]?.[0] as { buildingBlocks: Array<{ type: string }> };
    expect(saved.buildingBlocks.some((b) => b.type === 'text')).toBe(true);
  });

  it('CrossRefFormatDialog assigns characterStyleName per building block on save', () => {
    const upsertCrossReferenceFormat = vi.fn().mockReturnValue(true);
    const editManager = { upsertCrossReferenceFormat } as unknown as EditManager;
    render(
      <EditManagerProvider editManager={editManager}>
        <CrossRefFormatDialog
          open
          onOpenChange={() => {}}
          pageData={{
            width: 210,
            height: 297,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            styles: [{ name: '강조', type: 'character' }],
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );

    const nameInput = screen.getAllByRole('textbox')[0];
    if (!nameInput) throw new Error('name input missing');
    fireEvent.change(nameInput, { target: { value: '내 형식' } });

    // comboboxes: index 0 = "블록 추가", index 1+ = 블록별 문자 스타일 선택기
    const charStyleTrigger = screen.getAllByRole('combobox')[1];
    if (!charStyleTrigger) throw new Error('char style trigger missing');
    fireEvent.click(charStyleTrigger);
    const option = screen.getByRole('option', { name: '강조' });
    fireEvent.pointerDown(option);
    fireEvent.click(option);

    fireEvent.click(screen.getByRole('button', { name: '새 형식 저장' }));
    expect(upsertCrossReferenceFormat).toHaveBeenCalledTimes(1);
    const saved = upsertCrossReferenceFormat.mock.calls[0]?.[0] as {
      buildingBlocks: Array<{ type: string; characterStyleName?: string }>;
    };
    expect(saved.buildingBlocks.some((b) => b.characterStyleName === '강조')).toBe(true);
  });

  it('CrossReferencesPane convert button calls convertCrossReferenceToText', () => {
    const convertCrossReferenceToText = vi.fn().mockReturnValue(true);
    const editManager = {
      convertCrossReferenceToText,
      deleteCrossReference: vi.fn(),
      updateCrossReferences: vi.fn(),
      setCrossReferenceHighlight: vi.fn(),
      focusCrossReferenceSource: vi.fn(),
      focusTextAnchorInBody: vi.fn(),
      focusedTextFrame: null,
      focusedNote: null,
    } as unknown as EditManager;

    render(
      <EditManagerProvider editManager={editManager}>
        <CrossReferencesPane
          pageData={{
            width: 100,
            height: 100,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            textAnchors: [{ id: 'ta-1', name: '도입부' }],
            crossReferences: [
              {
                id: 'xr-1',
                destinationType: 'textAnchor',
                targetAnchorId: 'ta-1',
                formatId: 'preset-full-para',
                lastResolvedText: '도입부',
              },
            ],
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByTitle('일반 텍스트로 변환'));
    expect(convertCrossReferenceToText).toHaveBeenCalledWith('xr-1');
  });

  it('CrossReferencesPane highlights body token on hover and navigates on double-click', () => {
    const setCrossReferenceHighlight = vi.fn();
    const focusCrossReferenceSource = vi.fn();
    const focusTextAnchorInBody = vi.fn();
    const editManager = {
      setCrossReferenceHighlight,
      focusCrossReferenceSource,
      focusTextAnchorInBody,
      deleteCrossReference: vi.fn(),
      updateCrossReferences: vi.fn(),
      focusedTextFrame: null,
      focusedNote: null,
    } as unknown as EditManager;

    render(
      <EditManagerProvider editManager={editManager}>
        <CrossReferencesPane
          pageData={{
            width: 100,
            height: 100,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            textAnchors: [{ id: 'ta-1', name: '앵커명' }],
            crossReferences: [
              {
                id: 'xr-1',
                destinationType: 'paragraph',
                formatId: 'preset-page-num',
                lastResolvedText: '12쪽',
              },
            ],
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );

    const refRow = screen.getByText('12쪽').parentElement!.parentElement as HTMLElement;
    fireEvent.mouseOver(refRow);
    expect(setCrossReferenceHighlight).toHaveBeenCalledWith({ type: 'reference', id: 'xr-1' });
    fireEvent.doubleClick(refRow);
    expect(focusCrossReferenceSource).toHaveBeenCalledWith('xr-1');
    fireEvent.mouseOut(refRow);
    expect(setCrossReferenceHighlight).toHaveBeenCalledWith(null);

    const anchorRow = screen.getByText('앵커명').parentElement as HTMLElement;
    fireEvent.mouseOver(anchorRow);
    expect(setCrossReferenceHighlight).toHaveBeenCalledWith({ type: 'anchor', id: 'ta-1' });
    fireEvent.doubleClick(anchorRow);
    expect(focusTextAnchorInBody).toHaveBeenCalledWith('ta-1');
  });

  it('CrossReferencesPane anchor delete button calls deleteTextAnchor without triggering row focus', () => {
    const deleteTextAnchor = vi.fn();
    const setCrossReferenceHighlight = vi.fn();
    const focusTextAnchorInBody = vi.fn();
    const editManager = {
      deleteTextAnchor,
      setCrossReferenceHighlight,
      focusTextAnchorInBody,
      focusedTextFrame: null,
      focusedNote: null,
    } as unknown as EditManager;

    render(
      <EditManagerProvider editManager={editManager}>
        <CrossReferencesPane
          pageData={{
            width: 100,
            height: 100,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            textAnchors: [{ id: 'ta-1', name: '앵커명' }],
            crossReferences: [],
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );

    const deleteBtn = screen.getByTitle('텍스트 앵커 삭제');
    fireEvent.keyDown(deleteBtn, { key: 'Enter' });
    fireEvent.keyDown(deleteBtn, { key: ' ' });
    expect(focusTextAnchorInBody).not.toHaveBeenCalled();

    fireEvent.click(deleteBtn);
    expect(setCrossReferenceHighlight).toHaveBeenCalledWith(null);
    expect(deleteTextAnchor).toHaveBeenCalledWith('ta-1');
  });

  it('shows "목차 스타일…" in LongDocRibbonGroup TOC menu and invokes onOpenTocStyles', () => {
    const onOpenTocStyles = vi.fn();
    render(
      <FeaturesProvider features={resolveFeatures({ toc: true, crossReferences: false, index: false, footnotes: false })}>
        <LongDocRibbonGroup isTextEditing={false} onOpenTocStyles={onOpenTocStyles} />
      </FeaturesProvider>,
    );

    const tocTrigger = screen.getByRole('button', { name: '목차' });
    fireEvent.click(tocTrigger);
    const stylesItem = screen.getByText('목차 스타일…');
    expect(stylesItem).toBeDefined();
    fireEvent.click(stylesItem);
    expect(onOpenTocStyles).toHaveBeenCalledTimes(1);
  });
});
