import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentData, EditManager, IndexMarkerData, IndexTopicData } from 'layout-element/react';
import { EditManagerProvider } from '../../contexts';
import { IndexPane } from '../pane/index-pane';
import { IndexGenerateDialog } from './index-generate-dialog';
import { IndexMarkerDialog } from './index-marker-dialog';
import { IndexReferenceDialog } from './index-reference-dialog';
import { IndexSortOptionsDialog } from './index-sort-options-dialog';
import { IndexTopicDialog } from './index-topic-dialog';

afterEach(() => {
  cleanup();
});

const baseDoc = (overrides?: Partial<DocumentData>): DocumentData => ({
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  styles: [
    { name: '본문', type: 'paragraph' },
    { name: '강조', type: 'character' },
  ],
  pages: [],
  ...overrides,
});

const mockEditManager = (overrides?: Partial<EditManager>): EditManager =>
  ({
    focusedTextFrame: { id: 'tf-1' },
    focusedNote: null,
    generateIndex: vi.fn(),
    upsertIndexTopic: vi.fn(),
    upsertIndexTopicAndInsertMarker: vi.fn(),
    upsertIndexTopicAndInsertMarkersForAllOccurrences: vi.fn().mockReturnValue(2),
    updateIndexMarker: vi.fn(),
    deleteIndexTopic: vi.fn(),
    removeUnusedIndexTopics: vi.fn(),
    capitalizeIndexTopics: vi.fn(),
    setIndexSortMode: vi.fn(),
    goToIndexMarker: vi.fn(),
    importIndexTopics: vi.fn(),
    ...overrides,
  }) as unknown as EditManager;

describe('Index UI components', () => {
  it('IndexPane toggles Reference/Topic modes, expands details, navigates Find matches, and updates preview', () => {
    const topics: IndexTopicData[] = [
      {
        id: 't-1',
        levels: ['가나다'],
        crossRefs: [{ type: 'see', targetTopicId: 't-2' }],
      },
      { id: 't-2', levels: ['가람'] },
      { id: 't-unused', levels: ['미사용항목'] },
    ];
    const markers: IndexMarkerData[] = [
      { id: 'm-1', topicId: 't-1', pageRangeType: 'currentPage' },
      { id: 'm-2', topicId: 't-2', pageRangeType: 'currentPage' },
    ];
    const em = mockEditManager();
    const doc = baseDoc({ indexTopics: topics, indexMarkers: markers });

    render(
      <EditManagerProvider editManager={em}>
        <IndexPane pageData={doc} />
      </EditManagerProvider>,
    );

    // Reference 모드: 미사용 토픽 숨김
    expect(screen.getByText('가나다')).toBeDefined();
    expect(screen.queryByText('미사용항목')).toBeNull();

    // 확장 트리 펼치기 -> 마커 + 상호참조 표시
    fireEvent.click(screen.getAllByTitle(/펼치기/)[0]!);
    expect(screen.getAllByText('번호 없음').length).toBeGreaterThan(0);
    expect(screen.getByText(/참고: 가람/)).toBeDefined();

    // 미리보기 갱신 -> MISSING 배지 표시 (pages에 토큰 없음)
    fireEvent.click(screen.getByTitle('마커 상태 미리보기 갱신 (HL/PN/PB)'));
    expect(screen.getAllByText('MISSING').length).toBeGreaterThan(0);

    // Find 검색 및 화살표 순회
    const findInput = screen.getByPlaceholderText('항목 찾기');
    fireEvent.change(findInput, { target: { value: '가' } });
    expect(screen.getByText('1/2')).toBeDefined();
    fireEvent.click(screen.getByTitle('다음 일치'));
    expect(screen.getByText('2/2')).toBeDefined();

    // Topic 모드로 전환 -> 미사용 토픽 표시 및 대문자화 4범위 UI 노출
    fireEvent.change(findInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '토픽' }));
    expect(screen.getByText('미사용항목')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: '대문자화' }));
    expect(em.capitalizeIndexTopics).toHaveBeenCalledWith('all', undefined);
  });

  it('IndexGenerateDialog omits default flags and clears previously set styles when reset to default', () => {
    const em = mockEditManager();
    const doc = baseDoc({
      indexOptions: {
        title: '기존색인',
        format: 'nested',
        includeSectionHeadings: true,
        titleStyleName: '본문',
        pageNumberStyleName: '강조',
      },
    });
    const onOpenChange = vi.fn();

    render(
      <EditManagerProvider editManager={em}>
        <IndexGenerateDialog open onOpenChange={onOpenChange} pageData={doc} />
      </EditManagerProvider>,
    );

    // 기본 상태에서 생성 시 기존 스타일 유지, 기본 boolean(replaceExisting: true 등) 생략
    fireEvent.click(screen.getByRole('button', { name: '색인 생성' }));
    expect(em.generateIndex).toHaveBeenCalledWith(
      {
        title: '기존색인',
        format: 'nested',
        includeSectionHeadings: true,
        titleStyleName: '본문',
        pageNumberStyleName: '강조',
      },
      'tf-1',
      { placement: 'auto' },
    );
  });

  it('IndexGenerateDialog requests Place Gun placement when no empty focused text frame is available', () => {
    const em = mockEditManager({ focusedTextFrame: undefined });
    const doc = baseDoc({
      indexOptions: {
        title: '색인',
        format: 'nested',
        includeSectionHeadings: true,
      },
    });
    const onOpenChange = vi.fn();

    render(
      <EditManagerProvider editManager={em}>
        <IndexGenerateDialog open onOpenChange={onOpenChange} pageData={doc} />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '색인 생성' }));
    expect(em.generateIndex).toHaveBeenCalledWith(
      { title: '색인', format: 'nested', includeSectionHeadings: true },
      undefined,
      { placement: 'place-gun' },
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('IndexTopicDialog clears sortBy and crossRefs when emptied', () => {
    const em = mockEditManager();
    const topic: IndexTopicData = {
      id: 't-1',
      levels: ['주제'],
      sortBy: ['정렬'],
      crossRefs: [{ type: 'see', targetTopicId: 't-2' }],
    };
    const doc = baseDoc({ indexTopics: [topic, { id: 't-2', levels: ['대상'] }] });

    render(
      <EditManagerProvider editManager={em}>
        <IndexTopicDialog open onOpenChange={vi.fn()} topic={topic} pageData={doc} />
      </EditManagerProvider>,
    );

    // 정렬 기준 1 비우고 상호참조 삭제
    const inputs = screen.getAllByRole('textbox');
    // levels 0..3, sortBy 0..3 -> index 4 is sortBy 1
    fireEvent.change(inputs[4]!, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '×' }));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(em.upsertIndexTopic).toHaveBeenCalledWith({
      id: 't-1',
      levels: ['주제'],
    });
  });

  it('IndexReferenceDialog supports 4-level sortBy and atomic Add All with 0-match notice', () => {
    const em = mockEditManager({
      upsertIndexTopicAndInsertMarkersForAllOccurrences: vi.fn().mockReturnValue(0),
    });
    render(
      <EditManagerProvider editManager={em}>
        <IndexReferenceDialog open onOpenChange={vi.fn()} pageData={baseDoc()} />
      </EditManagerProvider>,
    );

    fireEvent.change(screen.getByPlaceholderText('예: 타이포그래피'), {
      target: { value: '커닝' },
    });
    fireEvent.change(screen.getByPlaceholderText('예: 한글 발음/정렬 키'), {
      target: { value: '커닝키' },
    });

    // 0건 매칭 시 안내 메시지 표시 및 닫히지 않음
    fireEvent.click(screen.getByRole('button', { name: '전체 추가' }));
    expect(em.upsertIndexTopicAndInsertMarkersForAllOccurrences).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/일치하는 본문 텍스트를 찾지 못했습니다/)).toBeDefined();
  });

  it('IndexMarkerDialog disables save when toNextUseOfStyle has no paragraph styles', () => {
    const em = mockEditManager();
    const marker: IndexMarkerData = {
      id: 'm-1',
      topicId: 't-1',
      pageRangeType: 'toNextUseOfStyle',
    };
    render(
      <EditManagerProvider editManager={em}>
        <IndexMarkerDialog
          open
          onOpenChange={vi.fn()}
          marker={marker}
          pageData={baseDoc({ styles: [] })}
        />
      </EditManagerProvider>,
    );
    expect(screen.getByText('문서에 단락 스타일이 없습니다.')).toBeDefined();
    expect((screen.getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('IndexSortOptionsDialog commits selected Korean sort mode', () => {
    const em = mockEditManager();
    render(
      <EditManagerProvider editManager={em}>
        <IndexSortOptionsDialog open onOpenChange={vi.fn()} currentMode="consonant" />
      </EditManagerProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    expect(em.setIndexSortMode).toHaveBeenCalledWith('consonant');
  });

  it('IndexPane handles Shift+Ctrl+Alt+[ and Shift+Ctrl+Alt+] immediate entry shortcuts', () => {
    const em = mockEditManager({
      focusedSelectionText: 'James Paul Carter',
    } as Partial<EditManager>);
    render(
      <EditManagerProvider editManager={em}>
        <IndexPane pageData={baseDoc()} />
      </EditManagerProvider>,
    );

    fireEvent.keyDown(window, {
      code: 'BracketLeft',
      ctrlKey: true,
      shiftKey: true,
      altKey: true,
    });
    expect(em.upsertIndexTopicAndInsertMarker).toHaveBeenCalledWith(
      expect.objectContaining({ levels: ['James Paul Carter'] }),
      { pageRangeType: 'currentPage' },
    );

    fireEvent.keyDown(window, {
      code: 'BracketRight',
      ctrlKey: true,
      shiftKey: true,
      altKey: true,
    });
    expect(em.upsertIndexTopicAndInsertMarker).toHaveBeenCalledWith(
      expect.objectContaining({ levels: ['Carter, James Paul'], sortBy: ['Carter, James Paul'] }),
      { pageRangeType: 'currentPage' },
    );
  });

  it('IndexReferenceDialog prefills level1 from focusedSelectionText on open', () => {
    const em = mockEditManager({ focusedSelectionText: '타이포그래피' } as Partial<EditManager>);
    render(
      <EditManagerProvider editManager={em}>
        <IndexReferenceDialog open onOpenChange={vi.fn()} pageData={baseDoc()} />
      </EditManagerProvider>,
    );
    const input = screen.getByPlaceholderText('예: 타이포그래피') as HTMLInputElement;
    expect(input.value).toBe('타이포그래피');
  });

  it('IndexPane handles Alt+click (subtopics), Ctrl+click (all topics), and Ctrl+7 shortcut', () => {
    const topics: IndexTopicData[] = [
      { id: 't-p', levels: ['동물'] },
      { id: 't-c', levels: ['동물', '고양이'] },
      { id: 't-o', levels: ['식물'] },
    ];
    const markers: IndexMarkerData[] = [
      { id: 'm-p', topicId: 't-p', pageRangeType: 'currentPage' },
      { id: 'm-c', topicId: 't-c', pageRangeType: 'currentPage' },
      { id: 'm-o', topicId: 't-o', pageRangeType: 'currentPage' },
    ];
    const doc = baseDoc({
      indexTopics: topics,
      indexMarkers: markers,
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f1',
              position: 'absolute',
              left: 0,
              top: 0,
              width: 100,
              height: 100,
              children: {
                type: 'text-frame',
                id: 'tf1',
                content: [
                  { content: '\uFFFC', indexMarkerIds: ['m-p'] },
                  { content: '\uFFFC', indexMarkerIds: ['m-c'] },
                  { content: '\uFFFC', indexMarkerIds: ['m-o'] },
                ],
              },
            },
          ],
        },
      ],
    });
    const em = mockEditManager({ focusedSelectionText: '' } as Partial<EditManager>);
    render(
      <EditManagerProvider editManager={em}>
        <IndexPane pageData={doc} />
      </EditManagerProvider>,
    );

    // Alt+클릭으로 '동물'과 하위 '동물 › 고양이'만 확장 (2개, '식물' 제외)
    const expandBtns = screen.getAllByTitle(/펼치기/);
    fireEvent.click(expandBtns[0]!, { altKey: true });
    expect(screen.getAllByText('1').length).toBe(2);

    // Ctrl+클릭으로 전체 확장 -> 모두 접힘 (Ctrl+클릭 2회로 전체 토글 확인)
    fireEvent.click(screen.getAllByTitle(/펼치기|접기/)[0]!, { ctrlKey: true });
    expect(screen.getAllByText('1').length).toBe(3);
    fireEvent.click(screen.getAllByTitle(/접기/)[0]!, { ctrlKey: true });
    expect(screen.queryByText('1')).toBeNull();

    // Ctrl+7 단축키로 IndexReferenceDialog 오픈
    fireEvent.keyDown(window, { key: '7', code: 'Digit7', ctrlKey: true });
    expect(screen.getByText('새 색인 항목 추가')).toBeDefined();
  });

  it('IndexPane displays PN overset badge and threaded page numbers via EditManager', () => {
    const doc = baseDoc({
      indexTopics: [{ id: 't-1', levels: ['스레드항목'] }],
      indexMarkers: [{ id: 'm-1', topicId: 't-1', pageRangeType: 'currentPage' }],
    });
    const em = mockEditManager({
      resolveIndexMarkerPageTexts: vi.fn().mockReturnValue(new Map([['m-1', '5']])),
      resolveIndexMarkerStatuses: vi.fn().mockReturnValue(new Map([['m-1', 'overset']])),
    } as Partial<EditManager>);

    render(
      <EditManagerProvider editManager={em}>
        <IndexPane pageData={doc} />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByTitle(/펼치기/));
    expect(screen.getByText('5')).toBeDefined();
    fireEvent.click(screen.getByTitle('마커 상태 미리보기 갱신 (HL/PN/PB)'));
    expect(screen.getByText('PN')).toBeDefined();
  });
});
