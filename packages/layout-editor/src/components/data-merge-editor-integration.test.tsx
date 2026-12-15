import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ColorRegistry, FontLoader, type LayoutDocumentElement } from 'layout-element';
import type { DocumentData, OversetTextReport } from 'layout-element/react';
import { LayoutEditor, type LayoutEditorHandle } from './layout-editor';
import { resolveFeatures } from './features/features';
import { EditorResourceRegistry } from '../lib/editor-resources';
import { UnitProvider } from '../contexts/unit-context';

const TEXT_FRAME_ID = 'tf-merge';
const CSV_TEXT = 'Name,City\nAda,Seoul\nLin,Taipei';

type TextFrameModelHost = HTMLElement & { model?: { plainText: string } };

const makeTemplate = (): DocumentData => ({
  width: 200,
  height: 300,
  columns: 1,
  gap: 0,
  pageStart: 'left',
  spreadPages: 1,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
  pages: [{
    id: 'p1',
    width: 200,
    height: 300,
    paddingLeft: 10,
    paddingRight: 10,
    paddingTop: 10,
    paddingBottom: 10,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
    children: [{
      id: 'frame-merge',
      type: 'frame',
      position: 'absolute',
      left: 10,
      top: 10,
      width: 150,
      height: 60,
      children: {
        id: TEXT_FRAME_ID,
        type: 'text-frame',
        content: [
          '성명: ',
          { content: '«Name»', variable: 'dataField', dataFieldName: 'Name' },
          '\n도시: ',
          { content: '«City»', variable: 'dataField', dataFieldName: 'City' },
        ],
      },
    }],
  }],
});

const stubResources = (): void => {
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
    observe = (): void => {};
    unobserve = (): void => {};
    disconnect = (): void => {};
    takeRecords = (): IntersectionObserverEntry[] => [];
  } as unknown as typeof IntersectionObserver;

  globalThis.ResizeObserver = class {
    observe = (): void => {};
    unobserve = (): void => {};
    disconnect = (): void => {};
  } as unknown as typeof ResizeObserver;

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 600));

  EditorResourceRegistry.register({
    loadFonts: async () => [],
    loadColors: async () => [],
    loadStylePresets: async () => [],
    loadUnitConfig: async () => undefined,
  });
};

describe('LayoutEditor data merge integration', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it('previews records and hands the merged document to the host without altering the template', async (): Promise<void> => {
    const editorRef = React.createRef<LayoutEditorHandle>();
    const onMergeOutput = vi.fn();
    const oversetReport: OversetTextReport = { total: 0, frames: [] };
    const onReportOverset = vi.fn(async (): Promise<OversetTextReport> => oversetReport);

    const { container } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor
          ref={editorRef}
          initialPageData={makeTemplate()}
          webMcpEnabled={false}
          features={resolveFeatures({ dataMerge: true })}
          onMergeOutput={onMergeOutput}
          onReportOverset={onReportOverset}
        />
      </UnitProvider>,
    );

    const docEl = await waitFor(
      (): LayoutDocumentElement => {
        const el = container.querySelector<LayoutDocumentElement>('x-layout-document');
        if (!el) throw new Error('Layout document is not mounted');
        return el;
      },
      { timeout: 15000 },
    );
    const textFrame = await waitFor(
      (): TextFrameModelHost => {
        const el = docEl.querySelector<TextFrameModelHost>(`#${TEXT_FRAME_ID}`);
        if (!el?.model) throw new Error('Merge text frame is not laid out');
        return el;
      },
      { timeout: 15000 },
    );
    expect(textFrame.model?.plainText).toBe('성명: «Name»\n도시: «City»');

    fireEvent.click(screen.getByRole('tab', { name: '데이터 병합' }));
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]');
    if (!fileInput) throw new Error('CSV file input is missing');
    const csvFile = new File([CSV_TEXT], 'source.csv', { type: 'text/csv' });
    Object.defineProperty(csvFile, 'text', { value: () => Promise.resolve(CSV_TEXT) });
    fireEvent.change(fileInput, { target: { files: [csvFile] } });
    await waitFor(() => expect(screen.getByText('/ 2')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '미리보기' }));
    await waitFor(() => expect(textFrame.model?.plainText).toBe('성명: Ada\n도시: Seoul'), { timeout: 15000 });

    fireEvent.click(screen.getByRole('button', { name: '다음 레코드' }));
    await waitFor(() => expect(textFrame.model?.plainText).toBe('성명: Lin\n도시: Taipei'), { timeout: 15000 });

    fireEvent.click(screen.getByRole('button', { name: '미리보기' }));
    await waitFor(() => expect(textFrame.model?.plainText).toBe('성명: «Name»\n도시: «City»'), { timeout: 15000 });

    fireEvent.click(screen.getByRole('button', { name: '병합 문서 생성' }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: /옵션/ }));
    await user.click(await screen.findByRole('switch', { name: '병합 후 오버셋 리포트 생성' }));
    fireEvent.click(await screen.findByRole('button', { name: '병합' }));

    await waitFor(() => expect(onMergeOutput).toHaveBeenCalledTimes(1), { timeout: 15000 });
    const merged = onMergeOutput.mock.calls[0]?.[0] as DocumentData | undefined;
    if (!merged) throw new Error('onMergeOutput was called without a merged document');
    expect(merged.pages).toHaveLength(2);
    const serializedMerged = JSON.stringify(merged);
    expect(serializedMerged).not.toContain('«');
    expect(serializedMerged).not.toContain('"variable"');
    expect(serializedMerged).toContain('Ada');
    expect(serializedMerged).toContain('Taipei');
    expect(onMergeOutput.mock.calls[0]?.[1]).toEqual({ recordCount: 2 });

    await waitFor(() => expect(onReportOverset).toHaveBeenCalledWith(merged));
    expect(await screen.findByText('오버셋 텍스트가 없습니다.')).toBeTruthy();

    let current: DocumentData | null = null;
    await act(async () => {
      current = editorRef.current?.getPageData() ?? null;
    });
    expect(JSON.stringify(current)).toContain('"variable":"dataField"');
  });
});
