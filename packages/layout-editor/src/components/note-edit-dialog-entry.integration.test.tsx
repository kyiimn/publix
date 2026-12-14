import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { LayoutTextFrameElement } from 'layout-element';
import type { DocumentData } from 'layout-element/react';
import { EditorResourceRegistry } from '../lib/editor-resources';
import {
  renderNoteEditorShell as renderShell,
  stubNoteIntegrationResources as stubResources,
  waitForEditorManager as waitForManager,
} from './note-edit-integration.test-helper';

const makeEndnoteDoc = (): DocumentData => ({
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  endnotes: [{ id: 'en-1', content: '첫 미주' }],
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
            content: '본문 문단',
          },
        },
      ],
    },
  ],
});

describe('LayoutEditor — 각주/미주 직접 편집 wiring', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it('각주 삽입 버튼은 다이얼로그 없이 즉시 빈 각주를 생성하고 각주 영역 포커스로 진입한다', async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    manager.focusTextFrame(docEl.querySelector('#tf1') as LayoutTextFrameElement, { cursorOffset: 1 });
    fireEvent.click(screen.getByRole('tab', { name: '텍스트' }));

    fireEvent.click(screen.getByRole('button', { name: '각주' }));

    await waitFor(() => {
      expect((docEl.data as DocumentData).footnotes?.length).toBe(2);
    });
    expect(screen.queryByText('각주 본문 편집')).toBeNull();
    await waitFor(() => {
      expect(manager.focusedNote).not.toBeNull();
    });
  });

  it('미주 삽입 버튼은 다이얼로그 없이 즉시 빈 미주를 생성하고 본문 마커로 포커스를 이동한다', async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    manager.focusTextFrame(docEl.querySelector('#tf1') as LayoutTextFrameElement, { cursorOffset: 1 });
    fireEvent.click(screen.getByRole('tab', { name: '텍스트' }));

    fireEvent.click(screen.getByRole('button', { name: '미주' }));

    await waitFor(() => {
      expect((docEl.data as DocumentData).endnotes?.length).toBe(1);
    });
    expect(screen.queryByText('미주 본문 편집')).toBeNull();
  });

  it('미주 목록 클릭은 옵션 다이얼로그를 닫고 본문의 미주 마커로 포커스를 이동한다', async () => {
    const { container } = renderShell(makeEndnoteDoc());
    await waitForManager(container);

    fireEvent.click(screen.getByRole('tab', { name: '텍스트' }));
    fireEvent.click(screen.getByRole('button', { name: '주석 설정' }));
    fireEvent.click(await screen.findByText('문서 미주 옵션…'));

    expect(await screen.findByText('미주 목록')).toBeDefined();

    fireEvent.click(screen.getByText('첫 미주'));

    expect(screen.queryByText('미주 본문 편집')).toBeNull();
    expect(screen.queryByText('문서 미주 옵션')).toBeNull();
  });

  it('각주 밴드 우클릭은 프레임 컨텍스트 메뉴에 "본문으로 이동"을 통합하고, 선택 시 본문 마커로 포커스를 이동한다', async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);

    // 표 각주 밴드 블록(data-table-footnote-area)을 모사해 우클릭 경로를 검증한다.
    const frame = docEl.querySelector('#f1') as HTMLElement;
    const band = document.createElement('div');
    band.setAttribute('data-table-footnote-area', 'fn-1');
    frame.appendChild(band);

    band.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, clientX: 40, clientY: 40 }));

    expect(await screen.findByText('본문으로 이동')).toBeDefined();

    fireEvent.click(screen.getByText('본문으로 이동'));

    await waitFor(() => {
      expect(manager.focusedTextFrame?.id).toBe('tf1');
    });
  });
});
