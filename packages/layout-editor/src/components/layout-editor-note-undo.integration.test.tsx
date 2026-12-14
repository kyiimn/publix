import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, waitFor, cleanup } from '@testing-library/react';
import { LayoutDocumentElement, LayoutTextFrameElement } from 'layout-element';
import type { DocumentData } from 'layout-element/react';
import { EditorResourceRegistry } from '../lib/editor-resources';
import {
  renderNoteEditorShell as renderShell,
  stubNoteIntegrationResources as stubResources,
  waitForEditorManager as waitForManager,
} from './note-edit-integration.test-helper';

const noteContent = (docEl: LayoutDocumentElement): string => {
  const note = (docEl.data as DocumentData).footnotes?.[0];
  if (note === undefined) return '';
  return Array.isArray(note.content) ? note.content.map((item) => (typeof item === 'string' ? item : item.content)).join('') : note.content;
};

describe('LayoutEditor — 각주 편집 중 문서 Undo (7127ce1e 회귀)', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it('각주 textarea에서 Ctrl+Z가 native undo 대신 문서 undo를 실행한다', async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    const tfEl = docEl.querySelector('#tf1') as LayoutTextFrameElement;
    manager.textEditMode = true;
    tfEl.renderMode = 'dom';
    tfEl.flushRender?.();
    manager.focusNote('fn-1', 0, tfEl);
    const session = manager.noteEditSession;
    expect(session).not.toBeNull();
    const textarea = tfEl.shadowRoot?.querySelector<HTMLTextAreaElement>('textarea[data-footnote-edit]');
    expect(textarea).toBeTruthy();

    if (!textarea) throw new Error('note textarea not found');
    textarea.value = `X${textarea.value}`;
    textarea.setSelectionRange(1, 1);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => {
      expect(noteContent(docEl)).toContain('X');
    });

    // 각주 textarea는 editable target이지만 focusedNote가 있으면 문서 undo가 우선한다.
    fireEvent.keyDown(textarea, { key: 'z', ctrlKey: true });

    await waitFor(() => {
      expect(noteContent(docEl)).not.toContain('X');
    });
    // 세션은 유지되고 undo된 본문으로 재동기된다.
    expect(manager.focusedNote?.footnoteId).toBe('fn-1');
    expect(noteContent(docEl)).toContain('기존 각주');
    await waitFor(() => {
      const resyncedTa = tfEl.shadowRoot?.querySelector<HTMLTextAreaElement>('textarea[data-footnote-edit]');
      expect(resyncedTa?.value).toBe('기존 각주');
    });

    // Ctrl+Y redo도 각주 textarea에서 문서 redo로 동작하며 세션을 유지한다.
    const taBeforeRedo = tfEl.shadowRoot?.querySelector<HTMLTextAreaElement>('textarea[data-footnote-edit]');
    if (!taBeforeRedo) throw new Error('note textarea missing before redo');
    fireEvent.keyDown(taBeforeRedo, { key: 'y', ctrlKey: true });
    await waitFor(() => {
      expect(noteContent(docEl)).toContain('X');
      expect(manager.focusedNote?.footnoteId).toBe('fn-1');
      const resyncedRedoTa = tfEl.shadowRoot?.querySelector<HTMLTextAreaElement>('textarea[data-footnote-edit]');
      expect(resyncedRedoTa?.value).toBe('X기존 각주');
    });
  }, 30000);
});
