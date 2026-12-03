import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';

afterEach(() => {
  cleanup();
});
import { TextStyleCategoryEditor } from './text-style-category-editor';
import { DefineListsDialog } from '../dialog/define-lists-dialog';
import { DocumentResourcesProvider } from '../../contexts';
import { FeaturesProvider } from '../features/features-context';
import { DTP_PROFILE, resolveFeatures } from '../features/features';
import { UnitProvider } from '../../contexts/unit-context';
import { refDanglingStyleRule } from '../../lib/preflight/rules/document-reference-rules';
import { renameListInDocumentData } from '../util/layout-editor-utils';
import type { PreflightEvaluationContext } from '../../lib/preflight/preflight-types';
import type { DocumentData, ListDefinition, NamedStyleDefinition } from 'layout-element/react';

describe('Phase 3: listName UI, DefineListsDialog & nextStyle Preflight', () => {
  it('updates listStyle.listName in TextStyleCategoryEditor and manages lists in DefineListsDialog', () => {
    const onParagraphStyleChange = vi.fn();
    const onListsChange = vi.fn();
    const openDefineListsDialog = vi.fn();
    const lists: ListDefinition[] = [{ name: 'figure', continueAcrossStories: true, continueAcrossPages: true }];

    render(
      <UnitProvider companyUid="test-company">
        <FeaturesProvider features={resolveFeatures(DTP_PROFILE)}>
          <DocumentResourcesProvider
            value={{
              hasDocumentContext: true,
              colorOptions: [],
              colors: {},
              styles: [],
              lists,
              openDefineListsDialog,
            }}
          >
            <TextStyleCategoryEditor
              textStyle={{}}
              paragraphStyle={{ listStyle: { type: 'decimal' } }}
              onTextStyleChange={() => { }}
              onParagraphStyleChange={onParagraphStyleChange}
              fontOptions={[]}
              colorOptions={[]}
              initialCategory="list"
            />
            <DefineListsDialog
              open
              onOpenChange={() => { }}
              lists={lists}
              onListsChange={onListsChange}
            />
          </DocumentResourcesProvider>
        </FeaturesProvider>
      </UnitProvider>,
    );

    const listNameInput = screen.getByPlaceholderText('지역 목록 또는 시퀀스명');
    fireEvent.change(listNameInput, { target: { value: 'figure' } });
    expect(onParagraphStyleChange).toHaveBeenCalledWith({
      listStyle: { type: 'decimal', listName: 'figure' },
    });

    fireEvent.click(screen.getByText('목록 정의...'));
    expect(openDefineListsDialog).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId('define-lists-new-name'), { target: { value: 'table' } });
    fireEvent.click(screen.getByTestId('define-lists-add-btn'));
    fireEvent.click(screen.getByTestId('define-lists-save-btn'));
    expect(onListsChange).toHaveBeenCalledWith([
      { name: 'figure', continueAcrossStories: true, continueAcrossPages: true },
      { name: 'table', continueAcrossStories: true, continueAcrossPages: true },
    ]);

    // 목록 이름 변경(rename) 시 renamedLists 메타데이터와 함께 저장되어야 한다
    fireEvent.click(screen.getByTestId('define-lists-rename-btn-figure'));
    fireEvent.change(screen.getByTestId('define-lists-rename-input-figure'), { target: { value: '그림' } });
    fireEvent.click(screen.getByTestId('define-lists-rename-confirm-figure'));
    fireEvent.click(screen.getByTestId('define-lists-save-btn'));
    expect(onListsChange).toHaveBeenLastCalledWith(
      [
        { name: '그림', continueAcrossStories: true, continueAcrossPages: true },
        { name: 'table', continueAcrossStories: true, continueAcrossPages: true },
      ],
      [{ from: 'figure', to: '그림' }],
    );
  });

  it('flags missing nextStyle in refDanglingStyleRule while allowing cyclic nextStyle', () => {
    const styles: NamedStyleDefinition[] = [
      { name: '질문', nextStyle: '답변' },
      { name: '답변', nextStyle: '질문' },
      { name: '깨진스타일', nextStyle: '없는스타일' },
    ];
    const stylesByName = new Map(styles.map((s) => [s.name, s]));
    const ctx = {
      documentData: {
        width: 210,
        height: 297,
        columns: 1,
        gap: 0,
        paragraphStyle: {},
        textStyle: {},
        styles,
        pages: [],
      },
      stylesByName,
      frames: [],
      storyByTextFrameId: new Map(),
    } as unknown as PreflightEvaluationContext;

    const issues = refDanglingStyleRule.evaluate(ctx);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.id).toBe('ref-dangling-style:nextStyle:doc:깨진스타일');
  });

  it('renameListInDocumentData updates root, styles, pages, masters[].pages[], stories, and table cells', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { listStyle: { type: 'decimal', listName: 'figure' } },
      textStyle: {},
      styles: [
        { name: '캡션', paragraphStyle: { listStyle: { type: 'decimal', listName: 'figure' } } },
      ],
      stories: [
        {
          id: 's1',
          textFrameIds: ['tf1'],
          content: 'a',
          paragraphs: [{ paragraphStyle: { listStyle: { type: 'decimal', listName: 'figure' } } }],
        },
      ],
      masters: [
        {
          id: 'm1',
          prefix: 'A',
          name: 'Master A',
          pages: [
            {
              id: 'mp1',
              width: 210,
              height: 297,
              columns: 1,
              gap: 0,
              paragraphStyle: {},
              textStyle: {},
              children: [
                {
                  type: 'frame',
                  id: 'mf1',
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: 50,
                  height: 20,
                  children: {
                    type: 'text-frame',
                    id: 'mtf1',
                    content: 'master',
                    paragraphStyle: { listStyle: { type: 'decimal', listName: 'figure' } },
                  },
                },
              ],
            },
          ],
        },
      ],
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'tf_box',
              position: 'absolute',
              left: 0,
              top: 0,
              width: 50,
              height: 20,
              children: {
                type: 'table',
                id: 'tbl1',
                children: [
                  {
                    type: 'tr',
                    id: 'tr1',
                    height: 15,
                    children: [
                      {
                        type: 'td',
                        id: 'td1',
                        children: [
                          {
                            type: 'frame',
                            id: 'cell_f',
                            position: 'absolute',
                            left: 0,
                            top: 0,
                            width: 40,
                            height: 15,
                            children: {
                              type: 'text-frame',
                              id: 'cell_tf',
                              content: 'cell',
                              paragraphs: [{ paragraphStyle: { listStyle: { type: 'decimal', listName: 'figure' } } }],
                            },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const renamed = renameListInDocumentData(doc, 'figure', '그림');
    expect(renamed.paragraphStyle?.listStyle?.listName).toBe('그림');
    expect(renamed.styles?.[0]?.paragraphStyle?.listStyle?.listName).toBe('그림');
    expect(renamed.stories?.[0]?.paragraphs?.[0]?.paragraphStyle?.listStyle?.listName).toBe('그림');
    const masterTf = renamed.masters?.[0]?.pages?.[0]?.children?.[0]?.children;
    expect(masterTf && !Array.isArray(masterTf) && masterTf.type === 'text-frame' ? masterTf.paragraphStyle?.listStyle?.listName : undefined).toBe('그림');
    const tableNode = renamed.pages?.[0]?.children?.[0]?.children;
    const cellTf = tableNode && !Array.isArray(tableNode) && tableNode.type === 'table'
      ? tableNode.children?.[0]?.children?.[0]?.children?.[0]?.children
      : undefined;
    expect(cellTf && !Array.isArray(cellTf) && cellTf.type === 'text-frame' ? cellTf.paragraphs?.[0]?.paragraphStyle?.listStyle?.listName : undefined).toBe('그림');
  });
});
