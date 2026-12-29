// @vitest-environment jsdom
import * as React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { TooltipProvider } from '@publix/ui';
import { CmykSwatchDialog } from './cmyk-swatch-dialog';
import { NamedStyleDialog } from './named-style-dialog';
import { TextStyleRibbonGroup } from '../ribbon/text-style-ribbon-group';
import { LayoutEditor, type LayoutEditorHandle } from '../layout-editor';
import { FeaturesProvider } from '../features/features-context';
import { DTP_PROFILE, NEWSPAPER_PROFILE, resolveFeatures } from '../features/features';
import { DocumentResourcesProvider } from '../../contexts';
import { UnitProvider } from '../../contexts/unit-context';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { ColorRegistry, FontLoader, LayoutDocumentElement, LayoutFrameElement } from 'layout-element';
import type { CMYKColorSet, DocumentData, NamedStyleDefinition } from 'layout-element/react';

const renderWithProviders = (
  ui: React.ReactElement,
  features = resolveFeatures(DTP_PROFILE),
  docColors: CMYKColorSet = { K100: { c: 0, m: 0, y: 0, k: 255 } },
  docStyles: NamedStyleDefinition[] = [{ name: '본문', textStyle: { fontSize: 4 } }],
): ReturnType<typeof render> => {
  const colorOptions = Object.entries(docColors).map(([name, c]) => {
    const cmyk = 'kind' in c ? (c.kind === 'base' ? c.cmyk : undefined) : c;
    return {
      name,
      cyan: cmyk?.c ?? 0,
      magenta: cmyk?.m ?? 0,
      yellow: cmyk?.y ?? 0,
      black: cmyk?.k ?? 0,
    };
  });
  return render(
    <TooltipProvider>
      <UnitProvider companyUid="test-company">
        <FeaturesProvider features={features}>
          <DocumentResourcesProvider
            value={{
              hasDocumentContext: true,
              colorOptions,
              colors: docColors,
              styles: docStyles,
              lists: [],
              openNamedStyleDialog: vi.fn(),
              openCmykSwatchDialog: vi.fn(),
            }}
          >
            {ui}
          </DocumentResourcesProvider>
        </FeaturesProvider>
      </UnitProvider>
    </TooltipProvider>,
  );
};

describe('WU-4/5: In-app NamedStyle & CMYK Swatch Editing + Feature Gating', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    EditorResourceRegistry.register({
      loadFonts: async () => [{ name: 'Noto Sans KR' }],
      loadColors: async () => [{ name: 'AdminBlack', cyan: 0, magenta: 0, yellow: 0, black: 255 }],
      loadStylePresets: async () => [
        {
          uid: 'p1',
          name: '어드민본문',
          styleType: 'paragraph',
          sort: 1,
          textStyle: { fontSize: 5 },
          paragraphStyle: { textAlign: 'left' },
        },
      ],
    });
  });

  it('CmykSwatchDialog stages edits via 적용 and commits on 저장 (0~100% -> 0~255), tracking renames', () => {
    const onColorsChange = vi.fn();
    const onOpenChange = vi.fn();

    renderWithProviders(
      <CmykSwatchDialog
        open={true}
        onOpenChange={onOpenChange}
        colors={{ K100: { c: 0, m: 0, y: 0, k: 255 } }}
        onColorsChange={onColorsChange}
      />,
    );

    // 0. list badge + 저장 disabled while clean
    expect(screen.getByText('C 0% · M 0% · Y 0% · K 100%')).not.toBeNull();
    expect(screen.getByTestId<HTMLButtonElement>('cmyk-swatch-save-btn').disabled).toBe(true);

    // 1. rename K100 -> OceanBlack via 적용 (staged, no commit)
    fireEvent.change(screen.getByTestId('cmyk-swatch-name-input'), { target: { value: 'OceanBlack' } });
    fireEvent.click(screen.getByTestId('cmyk-swatch-apply-btn'));
    expect(onColorsChange).not.toHaveBeenCalled();
    expect(screen.getByText('OceanBlack')).not.toBeNull();

    // 2. 저장 commits staged set with the rename record
    fireEvent.click(screen.getByTestId('cmyk-swatch-save-btn'));
    expect(onColorsChange).toHaveBeenLastCalledWith(
      { OceanBlack: { c: 0, m: 0, y: 0, k: 255 } },
      [{ from: 'K100', to: 'OceanBlack' }],
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('CmykSwatchDialog stages create/delete, rejects "default", and does not auto-load admin', () => {
    const loadColorsSpy = vi.spyOn(EditorResourceRegistry, 'loadColors');
    const onColorsChange = vi.fn();

    renderWithProviders(
      <CmykSwatchDialog
        open={true}
        onOpenChange={() => {}}
        colors={{ K100: { c: 0, m: 0, y: 0, k: 255 } }}
        onColorsChange={onColorsChange}
      />,
    );

    // 1. delete is staged only (no commit, no admin load)
    fireEvent.click(screen.getByTestId('cmyk-swatch-delete-K100'));
    expect(onColorsChange).not.toHaveBeenCalled();
    expect(loadColorsSpy).not.toHaveBeenCalled();

    // 2. reject reserved name 'default' on 적용
    fireEvent.click(screen.getByTestId('cmyk-swatch-new-btn'));
    fireEvent.change(screen.getByTestId('cmyk-swatch-name-input'), { target: { value: 'default' } });
    fireEvent.click(screen.getByTestId('cmyk-swatch-apply-btn'));
    expect(screen.getByTestId('cmyk-swatch-error').textContent).toContain('default');

    // 3. apply a valid swatch (C:100%, M:50%, Y:0%, K:0% -> 255, 128, 0, 0)
    fireEvent.change(screen.getByTestId('cmyk-swatch-name-input'), { target: { value: 'BrandBlue' } });
    fireEvent.change(screen.getByTestId('cmyk-input-c'), { target: { value: '100' } });
    fireEvent.change(screen.getByTestId('cmyk-input-m'), { target: { value: '50' } });
    fireEvent.change(screen.getByTestId('cmyk-input-y'), { target: { value: '0' } });
    fireEvent.change(screen.getByTestId('cmyk-input-k'), { target: { value: '0' } });
    fireEvent.click(screen.getByTestId('cmyk-swatch-apply-btn'));
    expect(onColorsChange).not.toHaveBeenCalled();
    expect(screen.getByText('BrandBlue')).not.toBeNull();

    // 4. 저장 commits the staged result (delete K100 + add BrandBlue), no rename
    fireEvent.click(screen.getByTestId('cmyk-swatch-save-btn'));
    expect(onColorsChange).toHaveBeenLastCalledWith(
      { BrandBlue: { c: 255, m: 128, y: 0, k: 0 } },
      undefined,
    );
  });

  it('CmykSwatchDialog confirms before discarding unsaved changes', () => {
    const onColorsChange = vi.fn();
    const onOpenChange = vi.fn();

    renderWithProviders(
      <CmykSwatchDialog
        open={true}
        onOpenChange={onOpenChange}
        colors={{ K100: { c: 0, m: 0, y: 0, k: 255 } }}
        onColorsChange={onColorsChange}
      />,
    );

    // stage a rename
    fireEvent.change(screen.getByTestId('cmyk-swatch-name-input'), { target: { value: 'OceanBlack' } });
    fireEvent.click(screen.getByTestId('cmyk-swatch-apply-btn'));

    // closing with unsaved changes opens the confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.getByText('저장하지 않은 변경이 있습니다')).not.toBeNull();

    // discard closes without committing
    fireEvent.click(screen.getByTestId('cmyk-swatch-discard-btn'));
    expect(onColorsChange).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('CmykSwatchDialog stages admin defaults (초기화) and commits on 저장', async () => {
    const loadColorsSpy = vi.spyOn(EditorResourceRegistry, 'loadColors');
    const onColorsChange = vi.fn();

    renderWithProviders(
      <CmykSwatchDialog
        open={true}
        onOpenChange={() => {}}
        colors={{}}
        onColorsChange={onColorsChange}
      />,
    );

    fireEvent.click(screen.getByTestId('cmyk-swatch-load-admin-btn'));
    await waitFor(() => {
      expect(loadColorsSpy).toHaveBeenCalledTimes(1);
    });
    // 초기화 is staged only — no commit until 저장
    expect(onColorsChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('cmyk-swatch-save-btn'));
    expect(onColorsChange).toHaveBeenLastCalledWith(
      { AdminBlack: { c: 0, m: 0, y: 0, k: 255 } },
      undefined,
    );
  });

  it('NamedStyleDialog stages create/delete and admin sync (초기화), committing on 저장', async () => {
    const loadPresetsSpy = vi.spyOn(EditorResourceRegistry, 'loadStylePresets');
    const onStylesChange = vi.fn();

    renderWithProviders(
      <NamedStyleDialog
        open={true}
        onOpenChange={() => {}}
        styles={[{ name: '본문', textStyle: { fontSize: 4 } }]}
        onStylesChange={onStylesChange}
      />,
    );

    // Delete the only style -> staged only, must NOT auto-reload admin
    fireEvent.click(screen.getByTestId('named-style-delete-btn'));
    expect(onStylesChange).not.toHaveBeenCalled();
    expect(loadPresetsSpy).not.toHaveBeenCalled();

    // Create a new style via 적용 (staged, no commit)
    fireEvent.click(screen.getByTestId('named-style-create-btn'));
    fireEvent.change(screen.getByTestId('named-style-name-input'), { target: { value: '소제목' } });
    fireEvent.click(screen.getByTestId('named-style-apply-btn'));
    expect(onStylesChange).not.toHaveBeenCalled();
    expect(screen.getByText('소제목')).not.toBeNull();

    // 저장 commits the staged result (delete 본문 + add 소제목)
    fireEvent.click(screen.getByTestId('named-style-save-btn'));
    expect(onStylesChange).toHaveBeenLastCalledWith([{ name: '소제목' }]);

    // Explicit admin sync (초기화) is staged only
    fireEvent.click(screen.getByTestId('named-style-load-admin-btn'));
    await waitFor(() => {
      expect(loadPresetsSpy).toHaveBeenCalledTimes(1);
    });
    expect(onStylesChange).toHaveBeenCalledTimes(1);

    // 저장 commits the admin defaults
    fireEvent.click(screen.getByTestId('named-style-save-btn'));
    expect(onStylesChange).toHaveBeenLastCalledWith([
      {
        name: '어드민본문',
        sort: 1,
        textStyle: { fontSize: 5 },
        paragraphStyle: { textAlign: 'left' },
      },
    ]);
  });

  it('Gates style & color editing actions by features.styleAndColorEditing (NEWSPAPER_PROFILE vs DTP_PROFILE)', async () => {
    const baseProps = {
      textStyle: { fontSize: 4 },
      onTextStyleChange: vi.fn(),
      paragraphStyle: { textAlign: 'left' as const },
      onParagraphStyleChange: vi.fn(),
      textFrameFrameCount: 1,
      selectionKey: 'sel-1',
      fontOptions: [{ name: 'Noto Sans KR' }],
      colorOptions: [{ name: 'K100', cyan: 0, magenta: 0, yellow: 0, black: 255 }],
      styleOptions: [{ value: '본문', label: '본문' }],
      styleName: '본문',
      styleNameMixed: false,
      styleNameOverride: true,
      onStyleNameChange: vi.fn(),
      characterStyleOptions: [{ value: '강조', label: '강조' }],
      characterStyleName: '강조',
      characterStyleNameMixed: false,
      characterStyleNameOverride: true,
      characterStyleDisabled: false,
      onCharacterStyleNameChange: vi.fn(),
      onClearParagraphOverrides: vi.fn(),
      onRedefineParagraphStyle: vi.fn(),
      onClearCharacterOverrides: vi.fn(),
      onRedefineCharacterStyle: vi.fn(),
    };

    const { unmount } = renderWithProviders(
      <TextStyleRibbonGroup {...baseProps} />,
      resolveFeatures(NEWSPAPER_PROFILE),
    );
    expect(screen.queryByTestId('paragraph-style-actions-trigger')).toBeNull();
    expect(screen.queryByTestId('character-style-actions-trigger')).toBeNull();
    unmount();

    renderWithProviders(
      <TextStyleRibbonGroup {...baseProps} colorOptions={[]} />,
      resolveFeatures(DTP_PROFILE),
    );
    expect(screen.getByTestId('paragraph-style-actions-trigger')).not.toBeNull();
    expect(screen.getByTestId('character-style-actions-trigger')).not.toBeNull();

    // 문단 스타일 옵션 메뉴 클릭 -> Clear Overrides / Redefine Style / 스타일 관리 호출 검증
    fireEvent.click(screen.getByTestId('paragraph-style-actions-trigger'));
    await waitFor(() => {
      expect(screen.getByTestId('clear-paragraph-overrides-item')).not.toBeNull();
    });
    fireEvent.click(screen.getByTestId('clear-paragraph-overrides-item'));
    expect(baseProps.onClearParagraphOverrides).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('paragraph-style-actions-trigger'));
    await waitFor(() => {
      expect(screen.getByTestId('redefine-paragraph-style-item')).not.toBeNull();
    });
    fireEvent.click(screen.getByTestId('redefine-paragraph-style-item'));
    expect(baseProps.onRedefineParagraphStyle).toHaveBeenCalledTimes(1);

    // 문자 스타일 옵션 메뉴 클릭 -> Clear Overrides / Redefine Style 호출 검증
    fireEvent.click(screen.getByTestId('character-style-actions-trigger'));
    await waitFor(() => {
      expect(screen.getByTestId('clear-character-overrides-item')).not.toBeNull();
    });
    fireEvent.click(screen.getByTestId('clear-character-overrides-item'));
    expect(baseProps.onClearCharacterOverrides).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('character-style-actions-trigger'));
    await waitFor(() => {
      expect(screen.getByTestId('redefine-character-style-item')).not.toBeNull();
    });
    fireEvent.click(screen.getByTestId('redefine-character-style-item'));
    expect(baseProps.onRedefineCharacterStyle).toHaveBeenCalledTimes(1);

    // 색상 0개일 때 글자색 드롭다운 열림 + 안내 문구 + 색상 관리 메뉴 검증
    fireEvent.click(screen.getByText('글자색'));
    await waitFor(() => {
      expect(screen.getByText('등록된 색상이 없습니다')).not.toBeNull();
      expect(screen.getByTestId('open-cmyk-swatch-manager-item')).not.toBeNull();
    });
  });

  it('NamedStyleDialog stages duplicate and rename (propagating basedOn), supports character tab', () => {
    const onStylesChange = vi.fn();
    renderWithProviders(
      <NamedStyleDialog
        open={true}
        onOpenChange={() => {}}
        styles={[
          { name: '본문', textStyle: { fontSize: 4 } },
          { name: '인용', basedOn: '본문', textStyle: { fontSize: 3.5 } },
          { name: '강조', type: 'character', textStyle: { fontWeight: 700 } },
        ]}
        onStylesChange={onStylesChange}
      />,
    );

    // 복제는 스테이징만 (커밋 없음)
    fireEvent.click(screen.getByTestId('named-style-duplicate-btn'));
    expect(onStylesChange).not.toHaveBeenCalled();

    // '본문' 이름 변경 -> 적용으로 스테이징, 자식 '인용'의 basedOn도 함께 갱신됨
    fireEvent.click(screen.getByTestId('named-style-item-본문'));
    fireEvent.change(screen.getByTestId('named-style-name-input'), { target: { value: '기본본문' } });
    fireEvent.click(screen.getByTestId('named-style-apply-btn'));
    expect(onStylesChange).not.toHaveBeenCalled();

    // 저장이 스테이징 결과(복제 + 이름변경)를 한 번에 확정
    fireEvent.click(screen.getByTestId('named-style-save-btn'));
    expect(onStylesChange).toHaveBeenLastCalledWith([
      { name: '기본본문', textStyle: { fontSize: 4 } },
      { name: '인용', basedOn: '기본본문', textStyle: { fontSize: 3.5 } },
      { name: '강조', type: 'character', textStyle: { fontWeight: 700 } },
      { name: '본문 사본', textStyle: { fontSize: 4 } },
    ]);

    // 문자 스타일 탭 전환
    fireEvent.click(screen.getByTestId('named-style-tab-character'));
    expect(screen.getByTestId('named-style-item-강조')).not.toBeNull();
  });

  it('NamedStyleDialog confirms before discarding unsaved changes', () => {
    const onStylesChange = vi.fn();
    const onOpenChange = vi.fn();

    renderWithProviders(
      <NamedStyleDialog
        open={true}
        onOpenChange={onOpenChange}
        styles={[{ name: '본문', textStyle: { fontSize: 4 } }]}
        onStylesChange={onStylesChange}
      />,
    );

    // stage a rename
    fireEvent.change(screen.getByTestId('named-style-name-input'), { target: { value: '기본본문' } });
    fireEvent.click(screen.getByTestId('named-style-apply-btn'));

    // closing with unsaved changes opens the confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.getByText('저장하지 않은 변경이 있습니다')).not.toBeNull();

    // discard closes without committing
    fireEvent.click(screen.getByTestId('named-style-discard-btn'));
    expect(onStylesChange).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('NamedStyleDialog loads fallback colorOptions when mounted standalone without DocumentResourcesProvider', async () => {
    const loadColorsSpy = vi.spyOn(EditorResourceRegistry, 'loadColors');
    render(
      <TooltipProvider>
        <UnitProvider companyUid="test-company">
          <NamedStyleDialog
            open={true}
            onOpenChange={() => {}}
            styles={[{ name: '본문', textStyle: { fontSize: 4 } }]}
            onStylesChange={vi.fn()}
          />
        </UnitProvider>
      </TooltipProvider>,
    );
    await waitFor(() => {
      expect(loadColorsSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('LayoutEditor E2E: Redefine Style updates document styles, clears local overrides, and reverts atomically with single Ctrl+Z', async () => {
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
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, 0, 400, 600),
    );

    const initialDoc: DocumentData = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      styles: [
        {
          name: '본문',
          type: 'paragraph',
          textStyle: { fontSize: 4, color: 'K100' },
          paragraphStyle: { textAlign: 'left' },
        },
      ],
      colors: {
        K100: { c: 0, m: 0, y: 0, k: 255 },
      },
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          columns: 2,
          gap: 5,
          paddingTop: 15,
          paddingRight: 15,
          paddingBottom: 15,
          paddingLeft: 15,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
          children: [
            {
              id: 'frame-1',
              type: 'frame',
              position: 'absolute',
              left: 15,
              top: 15,
              width: 100,
              height: 40,
              zIndex: 0,
              children: {
                id: 'tf-1',
                type: 'text-frame',
                styleName: '본문',
                textStyle: { fontSize: 10 },
                paragraphStyle: { textAlign: 'center' },
                content: 'Hello',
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
      expect(el!.editManager).toBeTruthy();
      return el!;
    }, { timeout: 15000 });

    const frame1 = await waitFor(() => {
      const f = docEl.querySelector<LayoutFrameElement>('#frame-1');
      expect(f).toBeTruthy();
      return f!;
    }, { timeout: 15000 });

    act(() => {
      docEl.editManager!.layoutEditMode = { type: 'move' };
      docEl.editManager!.selectLayout([frame1]);
    });

    const beforeData = editorRef.current?.getPageData();
    const beforeTf = beforeData?.pages?.[0]?.children?.[0]?.children as {
      textStyle?: Record<string, unknown>;
      paragraphStyle?: Record<string, unknown>;
    };
    expect(beforeTf.textStyle).toEqual({ fontSize: 10 });

    fireEvent.click(screen.getByRole('tab', { name: '텍스트' }));

    await waitFor(() => {
      expect(screen.getByTestId('paragraph-style-actions-trigger')).not.toBeNull();
    });

    fireEvent.click(screen.getByTestId('paragraph-style-actions-trigger'));
    await waitFor(() => {
      const item = screen.getByTestId('redefine-paragraph-style-item');
      expect(item.getAttribute('aria-disabled')).not.toBe('true');
    });

    fireEvent.click(screen.getByTestId('redefine-paragraph-style-item'));

    await waitFor(() => {
      const data = editorRef.current?.getPageData();
      const bodyStyle = data?.styles?.find((s) => s.name === '본문');
      expect(bodyStyle?.textStyle).toEqual({ fontSize: 10, color: 'K100' });
      expect(bodyStyle?.paragraphStyle).toEqual({ textAlign: 'center' });
      const tf = data?.pages?.[0]?.children?.[0]?.children as {
        textStyle?: Record<string, unknown>;
        paragraphStyle?: Record<string, unknown>;
      };
      expect(tf.textStyle ?? {}).toEqual({});
      expect(tf.paragraphStyle ?? {}).toEqual({});
    });

    // 단일 Ctrl+Z로 스타일 정의와 로컬 오버라이드가 동시에 원복되어야 한다
    await act(async () => {
      fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });

    await waitFor(() => {
      const data = editorRef.current?.getPageData();
      const bodyStyle = data?.styles?.find((s) => s.name === '본문');
      expect(bodyStyle?.textStyle).toEqual({ fontSize: 4, color: 'K100' });
      expect(bodyStyle?.paragraphStyle).toEqual({ textAlign: 'left' });
      const tf = data?.pages?.[0]?.children?.[0]?.children as {
        textStyle?: Record<string, unknown>;
        paragraphStyle?: Record<string, unknown>;
      };
      expect(tf.textStyle).toEqual({ fontSize: 10 });
      expect(tf.paragraphStyle).toEqual({ textAlign: 'center' });
    });

    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
  });
});
