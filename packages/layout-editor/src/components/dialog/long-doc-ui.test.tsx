import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EditManagerProvider } from '../../contexts';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { LongDocRibbonGroup } from '../ribbon/long-doc-ribbon-group';
import { CrossReferencesPane } from '../pane/cross-references-pane';
import { IndexPane } from '../pane/index-pane';
import { FootnoteEditDialog } from './footnote-edit-dialog';
import { resolveTocPlacedTargetFrameId } from './toc-dialog';
import type { DocumentData } from 'layout-element/react';
import type { EditManager } from 'layout-element/react';
import type { ParagraphBlockStyle, TextInlineData } from 'layout-element';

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
});
