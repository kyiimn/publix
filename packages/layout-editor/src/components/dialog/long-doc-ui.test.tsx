import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditManagerProvider } from '../../contexts';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { LongDocRibbonGroup } from '../ribbon/long-doc-ribbon-group';
import { CrossReferencesPane } from '../pane/cross-references-pane';
import { IndexPane } from '../pane/index-pane';
import { FootnoteEditDialog } from './footnote-edit-dialog';
import { FootnoteOptionsDialog } from './footnote-options-dialog';
import { EndnoteOptionsDialog } from './endnote-options-dialog';
import { CrossRefFormatDialog } from './cross-ref-format-dialog';
import { resolveTocPlacedTargetFrameId } from './toc-dialog';
import { DEFAULT_FOOTNOTE_OPTIONS, type DocumentData, type EditManager } from 'layout-element/react';
import type { ParagraphBlockStyle, TextInlineData } from 'layout-element';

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

  it('renders FootnoteEditDialog when footnoteId is provided', () => {
    const onOpenChange = vi.fn();
    render(
      <FootnoteEditDialog
        footnoteId="fn-1"
        onOpenChange={onOpenChange}
        pageData={{
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          footnotes: [{ id: 'fn-1', content: '초기 각주 내용' }],
          pages: [],
        }}
      />,
    );
    expect(screen.getByText('각주 본문 편집')).toBeDefined();
    expect((screen.getByDisplayValue('초기 각주 내용') as HTMLTextAreaElement).value).toBe('초기 각주 내용');
  });

  it('saves rich footnote content with unchanged runs preserved and paragraphs passed through', () => {
    const boldRunStyle = { fontWeight: 700 };
    const richContent: (string | TextInlineData)[] = [
      '가',
      '중간',
      { content: '볼드', textInlineStyle: boldRunStyle },
      '다',
    ];
    const noteParagraphs = [{ styleName: '본문' }] as ParagraphBlockStyle[];
    const updateFootnoteContent = vi.fn();
    const editManager = { updateFootnoteContent } as unknown as EditManager;
    const onOpenChange = vi.fn();

    render(
      <EditManagerProvider editManager={editManager}>
        <FootnoteEditDialog
          footnoteId="fn-1"
          onOpenChange={onOpenChange}
          pageData={{
            width: 100,
            height: 100,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            footnotes: [{ id: 'fn-1', content: richContent, paragraphs: noteParagraphs }],
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );

    // rich content의 평문 이어붙임 값이 textarea에 표시된다
    expect(screen.getByDisplayValue('가중간볼드다')).toBeDefined();

    fireEvent.change(screen.getByDisplayValue('가중간볼드다'), {
      target: { value: '가중간볼드다라' },
    });
    fireEvent.click(screen.getByRole('button', { name: '적용' }));

    expect(updateFootnoteContent).toHaveBeenCalledTimes(1);
    const [calledId, calledContent, calledParagraphs] = updateFootnoteContent.mock.calls[0] as [
      string,
      (string | TextInlineData)[],
      ParagraphBlockStyle[] | undefined,
    ];
    expect(calledId).toBe('fn-1');
    // 변경되지 않은 런은 깊은 비교로 원본 필드 보존
    expect(calledContent).toEqual([
      '가중간',
      { content: '볼드', textInlineStyle: { fontWeight: 700 } },
      '다라',
    ]);
    // 원본 참조 단언 — 진한 런의 스타일 객체는 원본 그대로
    const boldRun = calledContent.find((c): c is TextInlineData => typeof c !== 'string');
    expect(boldRun?.content).toBe('볼드');
    expect(boldRun?.textInlineStyle).toBe(boldRunStyle);
    // \n 변화 없음 — paragraphs는 원본 참조 전달 (splice 무변경 계약)
    expect(calledParagraphs).toBe(noteParagraphs);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('does not call updateFootnoteContent when the text is unchanged', () => {
    const updateFootnoteContent = vi.fn();
    const editManager = { updateFootnoteContent } as unknown as EditManager;
    const onOpenChange = vi.fn();

    render(
      <EditManagerProvider editManager={editManager}>
        <FootnoteEditDialog
          footnoteId="fn-1"
          onOpenChange={onOpenChange}
          pageData={{
            width: 100,
            height: 100,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            footnotes: [{ id: 'fn-1', content: '초기 각주 내용' }],
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '적용' }));

    expect(updateFootnoteContent).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('routes endnote dialog saves to updateEndnoteContent with run preservation', () => {
    const endnoteBold = { fontWeight: 700 };
    const updateEndnoteContent = vi.fn();
    const editManager = { updateEndnoteContent } as unknown as EditManager;
    const onOpenChange = vi.fn();

    render(
      <EditManagerProvider editManager={editManager}>
        <FootnoteEditDialog
          footnoteId="en-1"
          noteKind="endnote"
          onOpenChange={onOpenChange}
          pageData={{
            width: 100,
            height: 100,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            endnotes: [
              { id: 'en-1', content: ['가', { content: '볼드', textInlineStyle: endnoteBold }, '다'] },
            ],
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );
    expect(screen.getByText('미주 본문 편집')).toBeDefined();
    expect(screen.getByDisplayValue('가볼드다')).toBeDefined();

    fireEvent.change(screen.getByDisplayValue('가볼드다'), {
      target: { value: '가볼드다라' },
    });
    fireEvent.click(screen.getByRole('button', { name: '적용' }));

    expect(updateEndnoteContent).toHaveBeenCalledTimes(1);
    const [calledId, calledContent, calledParagraphs] = updateEndnoteContent.mock.calls[0] as [
      string,
      (string | TextInlineData)[],
      ParagraphBlockStyle[] | undefined,
    ];
    expect(calledId).toBe('en-1');
    // 저장 라우팅만 분기 — 스플라이스 산출(런 보존)은 각주 경로와 동일
    expect(calledContent).toEqual([
      '가',
      { content: '볼드', textInlineStyle: { fontWeight: 700 } },
      '다라',
    ]);
    const boldRun = calledContent.find((c): c is TextInlineData => typeof c !== 'string');
    expect(boldRun?.textInlineStyle).toBe(endnoteBold);
    expect(calledParagraphs).toBeUndefined();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('does not call updateEndnoteContent when the endnote text is unchanged', () => {
    const updateEndnoteContent = vi.fn();
    const editManager = { updateEndnoteContent } as unknown as EditManager;
    const onOpenChange = vi.fn();

    render(
      <EditManagerProvider editManager={editManager}>
        <FootnoteEditDialog
          footnoteId="en-1"
          noteKind="endnote"
          onOpenChange={onOpenChange}
          pageData={{
            width: 100,
            height: 100,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            endnotes: [{ id: 'en-1', content: '미주 본문' }],
            pages: [],
          }}
        />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '적용' }));

    expect(updateEndnoteContent).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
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

    expect(resolveTocPlacedTargetFrameId(emptyTargetPage, 'tf-empty')).toBe('tf-empty');
    expect(resolveTocPlacedTargetFrameId(emptyTargetPage, 'tf-body')).toBeUndefined();
    expect(resolveTocPlacedTargetFrameId(emptyTargetPage, undefined)).toBeUndefined();
    expect(resolveTocPlacedTargetFrameId(undefined, 'tf-empty')).toBeUndefined();
  });

  it('생성 커밋 직후(pageData 미갱신)에도 엔진 조회로 다이얼로그가 채워지고 저장이 커밋된다', () => {
    const updateFootnoteContent = vi.fn();
    const editManager = {
      readFootnote: () => ({ id: 'fn-1', content: ['엔진 노트 내용'] }),
      updateFootnoteContent,
    } as unknown as EditManager;
    const onOpenChange = vi.fn();

    render(
      <EditManagerProvider editManager={editManager}>
        <FootnoteEditDialog
          footnoteId="fn-1"
          onOpenChange={onOpenChange}
          pageData={{ width: 100, height: 100, columns: 1, gap: 0, paragraphStyle: {}, textStyle: {}, pages: [] }}
        />
      </EditManagerProvider>,
    );

    fireEvent.change(screen.getByDisplayValue('엔진 노트 내용'), {
      target: { value: '엔진 노트 내용2' },
    });
    fireEvent.click(screen.getByRole('button', { name: '적용' }));

    expect(updateFootnoteContent).toHaveBeenCalledTimes(1);
    const [calledId, calledContent, calledParagraphs] = updateFootnoteContent.mock.calls[0] as [
      string,
      (string | TextInlineData)[],
      ParagraphBlockStyle[] | undefined,
    ];
    expect(calledId).toBe('fn-1');
    expect(calledContent).toEqual(['엔진 노트 내용2']);
    expect(calledParagraphs).toBeUndefined();
    expect(onOpenChange).toHaveBeenCalledWith(false);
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
    const trigger = screen.getByRole('combobox');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: '고정 텍스트' }));
    fireEvent.click(screen.getByRole('button', { name: '새 형식 저장' }));
    expect(upsertCrossReferenceFormat).toHaveBeenCalledTimes(1);
    const saved = upsertCrossReferenceFormat.mock.calls[0]?.[0] as { buildingBlocks: Array<{ type: string }> };
    expect(saved.buildingBlocks.some((b) => b.type === 'text')).toBe(true);
  });
});
