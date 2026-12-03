import * as React from 'react';
import { DEFAULT_FONT_SIZE, type ParagraphStyle, type TextStyle } from 'layout-element/react';
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  TooltipProvider,
} from '@publix/ui';
import { ChevronDown, ChevronRight, Eraser, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useDocumentResources } from '../../contexts';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { useEditorFeatures } from '../features/features-context';
import { useEditorPanelState } from '../panel/panels-state-context';
import {
  NamedStyleSelector,
  type StyleOptionItem,
} from '../text-style/named-style-selector';
import { styleNamesEqual } from '../util/layout-editor-utils';
import type { ColorOption, FontOption, PartialParagraphStyle, PartialTextStyle } from '../text-style/text-style';
import {
  CharacterAdvancedSection,
  CharacterBasicSection,
  CharacterDecorationSection,
  ParagraphCompositionSection,
  ParagraphListSection,
  ParagraphSpacingSection,
} from '../text-style/sections';

type InspectorPersistedState = {
  charOpen?: boolean;
  charOptionsOpen?: boolean;
  paraOpen?: boolean;
  paraOptionsOpen?: boolean;
  listOpen?: boolean;
};

export type TextStyleInspectorPaneProps = {
  textStyle: PartialTextStyle | undefined;
  paragraphStyle: PartialParagraphStyle | undefined;
  onTextStyleChange: (patch: PartialTextStyle) => void;
  onParagraphStyleChange: (patch: PartialParagraphStyle) => void;
  textFrameFrameCount: number;
  styleOptions: readonly StyleOptionItem[];
  styleName: string | null | undefined;
  styleNameMixed: boolean;
  styleNameOverride: boolean;
  onStyleNameChange: (name: string | null) => void;
  characterStyleOptions: readonly StyleOptionItem[];
  characterStyleName: string | null | undefined;
  characterStyleNameMixed: boolean;
  characterStyleNameOverride: boolean;
  characterStyleDisabled: boolean;
  onCharacterStyleNameChange: (name: string | null) => void;
  onClearParagraphOverrides?: () => void;
  onRedefineParagraphStyle?: () => void;
  onApplyStyleThenNext?: (name: string) => void;
  onClearCharacterOverrides?: () => void;
  onRedefineCharacterStyle?: () => void;
  resourcesVersion?: number;
};

/**
 * InDesign Properties / Character / Paragraph 방식의 사이드바 상시 텍스트·스타일 편집 패널.
 */
export const TextStyleInspectorPane = ({
  textStyle,
  paragraphStyle,
  onTextStyleChange,
  onParagraphStyleChange,
  textFrameFrameCount,
  styleOptions,
  styleName,
  styleNameMixed,
  styleNameOverride,
  onStyleNameChange,
  characterStyleOptions,
  characterStyleName,
  characterStyleNameMixed,
  characterStyleNameOverride,
  characterStyleDisabled,
  onCharacterStyleNameChange,
  onClearParagraphOverrides,
  onRedefineParagraphStyle,
  onApplyStyleThenNext,
  onClearCharacterOverrides,
  onRedefineCharacterStyle,
  resourcesVersion = 0,
}: TextStyleInspectorPaneProps): React.ReactElement => {
  const idPrefix = React.useId();
  const { styleAndColorEditing: styleAndColorEditingFlag, lists: listsFeatureEnabled } = useEditorFeatures();
  const styleAndColorEditing = styleAndColorEditingFlag !== false;
  const docResources = useDocumentResources();
  const { state: panelStateRaw, setState: setPanelState } = useEditorPanelState<InspectorPersistedState>('style');
  const panelState = panelStateRaw ?? {};

  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [fallbackColorOptions, setFallbackColorOptions] = React.useState<ColorOption[]>([]);
  const colorOptions = docResources.hasDocumentContext ? docResources.colorOptions : fallbackColorOptions;

  React.useEffect(() => {
    let cancelled = false;
    void EditorResourceRegistry.loadFonts()
      .then((items) => {
        if (!cancelled) setFontOptions(items);
      })
      .catch(() => {});
    if (!docResources.hasDocumentContext) {
      void EditorResourceRegistry.loadColors()
        .then((items) => {
          if (!cancelled) setFallbackColorOptions(items);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [resourcesVersion, docResources.hasDocumentContext]);

  const charOpen = panelState.charOpen ?? true;
  const charOptionsOpen = panelState.charOptionsOpen ?? false;
  const paraOpen = panelState.paraOpen ?? true;
  const paraOptionsOpen = panelState.paraOptionsOpen ?? false;
  const listOpen = panelState.listOpen ?? Boolean(paragraphStyle?.listStyle && paragraphStyle.listStyle.type !== 'none');

  const textStyleDisabled = textStyle === undefined;
  const paragraphStyleDisabled = paragraphStyle === undefined;
  const allowUnset = textFrameFrameCount !== 1;
  const baseFontSizeMm = textStyle?.fontSize ?? DEFAULT_FONT_SIZE;

  const hasNextStyle = React.useMemo(
    () =>
      Boolean(
        styleName &&
          !styleNameMixed &&
          docResources.styles.some((s) => s.type !== 'character' && styleNamesEqual(s.name, styleName) && Boolean(s.nextStyle)),
      ),
    [styleName, styleNameMixed, docResources.styles],
  );

  return (
    <TooltipProvider>
      <div className="flex h-full flex-col overflow-hidden bg-background" data-testid="text-style-inspector-pane">
        {/* 고정 상단: 명명 스타일 카드 */}
        <div className="shrink-0 border-b bg-muted/20 p-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              명명 스타일
            </span>
            {styleAndColorEditing && docResources.openNamedStyleDialog && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-5 px-1.5 text-[11px]"
                onClick={() => docResources.openNamedStyleDialog?.('paragraph', styleName ?? undefined)}
              >
                <SlidersHorizontal className="size-3 mr-1" />
                스타일 관리
              </Button>
            )}
          </div>

          <div className="flex items-center gap-1 min-w-0">
            <NamedStyleSelector
              label="문단"
              options={styleOptions}
              styleName={styleName}
              mixed={styleNameMixed}
              override={styleNameOverride}
              onStyleNameChange={onStyleNameChange}
              disabled={textStyleDisabled}
              styleType="paragraph"
              showActionsMenu={styleAndColorEditing}
              onClearOverrides={onClearParagraphOverrides}
              onRedefineStyle={onRedefineParagraphStyle}
              onApplyStyleThenNext={onApplyStyleThenNext}
              hasNextStyle={hasNextStyle}
              onOpenStyleManager={() => docResources.openNamedStyleDialog?.('paragraph', styleName ?? undefined)}
              onOpenColorManager={() => docResources.openCmykSwatchDialog?.()}
              testIdPrefix="inspector-paragraph-style"
              className="flex-1"
            />
            {styleAndColorEditing && styleNameOverride && !textStyleDisabled && (
              <>
                {onClearParagraphOverrides && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    title="오버라이드 지우기"
                    aria-label="문단 오버라이드 지우기"
                    onClick={onClearParagraphOverrides}
                  >
                    <Eraser className="size-3.5" />
                  </Button>
                )}
                {onRedefineParagraphStyle && styleName && !styleNameMixed && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    title="현재 서식으로 스타일 재정의"
                    aria-label="문단 스타일 재정의"
                    onClick={onRedefineParagraphStyle}
                  >
                    <RefreshCw className="size-3.5" />
                  </Button>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-1 min-w-0">
            <NamedStyleSelector
              label="문자"
              options={characterStyleOptions}
              styleName={characterStyleName}
              mixed={characterStyleNameMixed}
              override={characterStyleNameOverride}
              onStyleNameChange={onCharacterStyleNameChange}
              disabled={characterStyleDisabled}
              styleType="character"
              showActionsMenu={styleAndColorEditing}
              onClearOverrides={onClearCharacterOverrides}
              onRedefineStyle={onRedefineCharacterStyle}
              onOpenStyleManager={() => docResources.openNamedStyleDialog?.('character', characterStyleName ?? undefined)}
              testIdPrefix="inspector-character-style"
              className="flex-1"
            />
            {styleAndColorEditing && characterStyleNameOverride && !characterStyleDisabled && (
              <>
                {onClearCharacterOverrides && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    title="문자 오버라이드 지우기"
                    aria-label="문자 오버라이드 지우기"
                    onClick={onClearCharacterOverrides}
                  >
                    <Eraser className="size-3.5" />
                  </Button>
                )}
                {onRedefineCharacterStyle && characterStyleName && !characterStyleNameMixed && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    title="현재 서식으로 문자 스타일 재정의"
                    aria-label="문자 스타일 재정의"
                    onClick={onRedefineCharacterStyle}
                  >
                    <RefreshCw className="size-3.5" />
                  </Button>
                )}
              </>
            )}
          </div>
        </div>

        {/* 스크롤 본문 */}
        {textStyleDisabled && paragraphStyleDisabled ? (
          <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-muted-foreground">
            텍스트 프레임을 선택하거나 텍스트를 편집하면 문자·문단 속성이 표시됩니다.
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto divide-y">
            {/* 문자 아코디언 */}
            <Collapsible
              open={charOpen}
              onOpenChange={(open) => setPanelState({ ...panelState, charOpen: open })}
              className="p-2.5"
            >
              <CollapsibleTrigger className="flex w-full items-center justify-between py-1 text-xs font-semibold text-foreground">
                <span>문자</span>
                {charOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2 flex flex-col gap-2.5">
                <CharacterBasicSection
                  textStyle={textStyle ?? {}}
                  onTextStyleChange={onTextStyleChange}
                  fontOptions={fontOptions}
                  colorOptions={colorOptions}
                  disabled={textStyleDisabled}
                  allowUnset={allowUnset}
                  layout="compact"
                  idPrefix={`${idPrefix}-char-basic`}
                />

                <div className="pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[11px] text-muted-foreground w-full justify-between"
                    onClick={() => setPanelState({ ...panelState, charOptionsOpen: !charOptionsOpen })}
                    data-testid="inspector-char-options-toggle"
                  >
                    <span>고급·장식 옵션</span>
                    {charOptionsOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                  </Button>
                  {charOptionsOpen && (
                    <div className="pt-2 flex flex-col gap-3 border-t mt-1">
                      <CharacterAdvancedSection
                        textStyle={textStyle ?? {}}
                        onTextStyleChange={onTextStyleChange}
                        disabled={textStyleDisabled}
                        allowUnset={allowUnset}
                        layout="compact"
                        idPrefix={`${idPrefix}-char-adv`}
                      />
                      <CharacterDecorationSection
                        textStyle={textStyle ?? {}}
                        onTextStyleChange={onTextStyleChange}
                        colorOptions={colorOptions}
                        disabled={textStyleDisabled}
                        allowUnset={allowUnset}
                        layout="compact"
                        idPrefix={`${idPrefix}-char-deco`}
                      />
                    </div>
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* 문단 아코디언 */}
            <Collapsible
              open={paraOpen}
              onOpenChange={(open) => setPanelState({ ...panelState, paraOpen: open })}
              className="p-2.5"
            >
              <CollapsibleTrigger className="flex w-full items-center justify-between py-1 text-xs font-semibold text-foreground">
                <span>문단</span>
                {paraOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2 flex flex-col gap-2.5">
                <ParagraphSpacingSection
                  paragraphStyle={paragraphStyle ?? {}}
                  onParagraphStyleChange={onParagraphStyleChange}
                  baseFontSizeMm={baseFontSizeMm}
                  scope="core"
                  disabled={paragraphStyleDisabled}
                  allowUnset={allowUnset}
                  layout="compact"
                  idPrefix={`${idPrefix}-para-core`}
                />

                <div className="pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[11px] text-muted-foreground w-full justify-between"
                    onClick={() => setPanelState({ ...panelState, paraOptionsOpen: !paraOptionsOpen })}
                    data-testid="inspector-para-options-toggle"
                  >
                    <span>들여쓰기·간격·조판</span>
                    {paraOptionsOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                  </Button>
                  {paraOptionsOpen && (
                    <div className="pt-2 flex flex-col gap-3 border-t mt-1">
                      <ParagraphSpacingSection
                        paragraphStyle={paragraphStyle ?? {}}
                        onParagraphStyleChange={onParagraphStyleChange}
                        baseFontSizeMm={baseFontSizeMm}
                        scope="indents"
                        disabled={paragraphStyleDisabled}
                        allowUnset={allowUnset}
                        layout="compact"
                        idPrefix={`${idPrefix}-para-indents`}
                      />
                      <ParagraphCompositionSection
                        paragraphStyle={paragraphStyle ?? {}}
                        onParagraphStyleChange={onParagraphStyleChange}
                        disabled={paragraphStyleDisabled}
                        allowUnset={allowUnset}
                        layout="compact"
                        idPrefix={`${idPrefix}-para-comp`}
                      />
                    </div>
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* 목록 아코디언 */}
            {listsFeatureEnabled && (
              <Collapsible
                open={listOpen}
                onOpenChange={(open) => setPanelState({ ...panelState, listOpen: open })}
                className="p-2.5"
              >
                <CollapsibleTrigger className="flex w-full items-center justify-between py-1 text-xs font-semibold text-foreground">
                  <span>목록</span>
                  {listOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-2">
                  <ParagraphListSection
                    listStyle={paragraphStyle?.listStyle}
                    colorOptions={colorOptions}
                    onChange={(nextListStyle: ParagraphStyle['listStyle']): void => {
                      onParagraphStyleChange({ listStyle: nextListStyle });
                    }}
                    disabled={paragraphStyleDisabled}
                    allowUnset={allowUnset}
                    layout="compact"
                    idPrefix={`${idPrefix}-list`}
                  />
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>
        )}
      </div>
    </TooltipProvider>
  );
};
