import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent } from '@testing-library/react';
import { LayoutDocumentElement, LayoutPageElement } from 'layout-element';
import type { DocumentData } from 'layout-element/react';
import { EditorResourceRegistry } from '../lib/editor-resources';
import {
  renderNoteEditorShell as renderShell,
  stubNoteIntegrationResources as stubResources,
  waitForEditorManager as waitForManager,
} from './note-edit-integration.test-helper';

const TOC_STYLE = { id: 'toc-1', name: '목차', title: '목차', entries: [{ sourceStyleName: 'H1', level: 1 }] };

const makeTocDoc = (): DocumentData => ({
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  styles: [{ name: 'H1', textStyle: { fontSize: 6 } }],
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
          left: 15,
          top: 15,
          width: 120,
          height: 60,
          children: {
            type: 'text-frame',
            id: 'tf1',
            content: ['첫 제목\n본문\n둘째 제목'],
            paragraphs: [{ styleName: 'H1' }, {}, { styleName: 'H1' }],
          },
        },
      ],
    },
  ],
});

type TocState = { styles: number; instances: number; tocStories: number; tocFrames: number; placeGun: number };

/** 호스트가 같은 프레임 안의 변경을 하나의 스냅샷으로 묶은 뒤까지 기다린다 (사용자 입력 간격). */
const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
};

const pressHistoryKey = async (key: string, shift: boolean): Promise<void> => {
  await act(async () => {
    fireEvent.keyDown(window, shift ? { key, ctrlKey: true, shiftKey: true } : { key, ctrlKey: true });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
};

const undo = (): Promise<void> => pressHistoryKey('z', false);
const redo = (): Promise<void> => pressHistoryKey('Z', true);

const tocTextOf = (doc: DocumentData): string => {
  const story = (doc.stories ?? []).find((s) => s.role === 'toc');
  const content = story?.content;
  return typeof content === 'string' ? content : (content ?? []).map((item) => (typeof item === 'string' ? item : item.content)).join('');
};

const tocStateOf = (docEl: LayoutDocumentElement, manager: LayoutDocumentElement['editManager']): TocState => {
  const doc = docEl.data as DocumentData;
  const tocFrameIds = new Set(
    (doc.stories ?? []).filter((s) => s.role === 'toc').flatMap((s) => s.textFrameIds ?? []),
  );
  const tocFrames = (doc.pages ?? []).reduce(
    (acc, page) =>
      acc +
      (page.children ?? []).filter((frame) => {
        const child = frame.children;
        return child !== undefined && !Array.isArray(child) && child.type === 'text-frame' && child.id !== undefined && tocFrameIds.has(child.id);
      }).length,
    0,
  );
  return {
    styles: doc.tocStyles?.length ?? 0,
    instances: doc.tocInstances?.length ?? 0,
    tocStories: (doc.stories ?? []).filter((s) => s.role === 'toc').length,
    tocFrames,
    placeGun: manager?.placeGunItems.length ?? 0,
  };
};

describe('LayoutEditor — 목차 Undo/Redo 배선', () => {
  beforeEach(() => stubResources());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it('자동 배치: 스타일 저장과 목차 생성이 각각 한 Undo 단계이며 Undo/Redo로 정확히 복원된다', async () => {
    const { container } = renderShell(makeTocDoc());
    const { docEl, manager } = await waitForManager(container);
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 0, instances: 0, tocStories: 0, tocFrames: 0, placeGun: 0 });

    expect(manager.upsertTocStyle(TOC_STYLE)).toBe(true);
    await settle();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 0, tocStories: 0, tocFrames: 0, placeGun: 0 });

    expect(manager.generateToc('toc-1')).not.toBeNull();
    await settle();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 1, tocStories: 1, tocFrames: 1, placeGun: 0 });

    await undo();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 0, tocStories: 0, tocFrames: 0, placeGun: 0 });
    await undo();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 0, instances: 0, tocStories: 0, tocFrames: 0, placeGun: 0 });

    await redo();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 0, tocStories: 0, tocFrames: 0, placeGun: 0 });
    await redo();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 1, tocStories: 1, tocFrames: 1, placeGun: 0 });
  }, 30000);

  it('Place Gun 배치: 확인(스타일 저장)과 클릭 배치가 두 단계로 기록되고 각 단계가 정확히 복원된다', async () => {
    const { container } = renderShell(makeTocDoc());
    const { docEl, manager } = await waitForManager(container);

    expect(manager.saveTocStyleAndGenerateToc(TOC_STYLE, undefined, { placement: 'place-gun' })).toBeNull();
    await settle();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 0, tocStories: 0, tocFrames: 0, placeGun: 1 });

    const pageEl = docEl.querySelector('x-layout-page') as LayoutPageElement | null;
    expect(pageEl).not.toBeNull();
    expect(
      manager.handlePlaceGunDocumentMouseDown(
        pageEl!,
        new MouseEvent('mousedown', { button: 0, clientX: 40, clientY: 150, bubbles: true, cancelable: true }),
      ),
    ).toBe(true);
    await settle();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 1, tocStories: 1, tocFrames: 1, placeGun: 0 });

    await undo();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 0, tocStories: 0, tocFrames: 0, placeGun: 0 });
    await undo();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 0, instances: 0, tocStories: 0, tocFrames: 0, placeGun: 0 });

    await redo();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 0, tocStories: 0, tocFrames: 0, placeGun: 0 });
    await redo();
    expect(tocStateOf(docEl, manager)).toEqual({ styles: 1, instances: 1, tocStories: 1, tocFrames: 1, placeGun: 0 });
  }, 30000);

  it('목차 업데이트와 스타일 삭제가 각각 한 Undo 단계이며 업데이트는 이전 목차 텍스트로 복원된다', async () => {
    const { container } = renderShell(makeTocDoc());
    const { docEl, manager } = await waitForManager(container);
    manager.upsertTocStyle(TOC_STYLE);
    await settle();
    manager.generateToc('toc-1');
    await settle();
    const beforeText = tocTextOf(docEl.data as DocumentData);
    expect(beforeText).toContain('목차\n첫 제목');

    manager.upsertTocStyle({ ...TOC_STYLE, title: '개정 목차' });
    await settle();
    expect(manager.updateToc('toc-1')).toBe(true);
    await settle();
    expect(tocTextOf(docEl.data as DocumentData)).toContain('개정 목차\n첫 제목');

    await undo();
    expect(tocTextOf(docEl.data as DocumentData)).toBe(beforeText);
    expect(tocStateOf(docEl, manager)).toMatchObject({ styles: 1, instances: 1, tocStories: 1 });

    expect(manager.deleteTocStyle('toc-1')).toBe(true);
    await settle();
    expect(tocStateOf(docEl, manager)).toMatchObject({ styles: 0, instances: 1, tocStories: 1 });

    await undo();
    expect(tocStateOf(docEl, manager)).toMatchObject({ styles: 1, instances: 1, tocStories: 1 });
    await redo();
    expect(tocStateOf(docEl, manager)).toMatchObject({ styles: 0, instances: 1, tocStories: 1 });
  }, 30000);
});
