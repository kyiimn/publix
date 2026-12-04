import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  Button,
} from '@publix/ui';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import { useDocumentResources } from '../../contexts';
import { useEditorFeatures } from '../features/features-context';
import { NamedStyleSelector, type StyleOptionItem } from '../text-style/named-style-selector';
import { TextStyleCategoryEditor } from '../text-style/text-style-category-editor';
import { applyStylePatch } from '../text-style/use-style-draft-state';
import { usePageStyleOptions } from './use-page-style-options';

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

type SeededFieldMap = Record<string, unknown>;

const extractSeededFields = (prop: PartialTextStyle | ParagraphStyle | undefined): SeededFieldMap =>
  prop === undefined ? {} : { ...prop };

export type TextStyleDialogProps = {
  /** 선택된 단락 프레임들의 병합된 텍스트 스타일. undefined면 텍스트 스타일 필드 비활성화. */
  textStyle: PartialTextStyle | undefined;
  /** 확인 시 텍스트 스타일 변경을 일괄 적용할 콜백. */
  onTextStyleChange: (style: PartialTextStyle) => void;
  /** 선택된 단락 프레임들의 병합된 단락 스타일. undefined면 단락 스타일 필드 비활성화. */
  paragraphStyle: PartialParagraphStyle | undefined;
  /** 확인 시 단락 스타일 변경을 일괄 적용할 콜백. */
  onParagraphStyleChange: (style: PartialParagraphStyle) => void;
  /**
   * 현재 선택된 프레임 중 textFrame를 포함한 프레임 개수.
   * 1개일 때 "선택안함" 옵션을 숨긴다.
   */
  textFrameFrameCount: number;
  /** Dialog 열림 상태. */
  open: boolean;
  /** Dialog 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /**
   * 선택 대상의 고유 키. 선택 대상이 바뀌거나 다이얼로그가 열릴 때
   * 로컬 상태를 prop과 동기화하는 데 사용된다.
   */
  selectionKey: string;
  /** 현재 선택된 문단 명명 스타일 참조 */
  styleName?: string | null | undefined;
  styleNameMixed?: boolean;
  styleNameOverride?: boolean;
  styleOptions?: readonly StyleOptionItem[];
  onStyleNameChange?: (name: string | null) => void;
  onClearParagraphOverrides?: () => void;
  onRedefineParagraphStyle?: () => void;
  /** 현재 선택된 문자 명명 스타일 참조 */
  characterStyleName?: string | null | undefined;
  characterStyleNameMixed?: boolean;
  characterStyleNameOverride?: boolean;
  characterStyleDisabled?: boolean;
  characterStyleOptions?: readonly StyleOptionItem[];
  onCharacterStyleNameChange?: (name: string | null) => void;
  onClearCharacterOverrides?: () => void;
  onRedefineCharacterStyle?: () => void;
};

/**
 * 글자/단락 스타일 편집 Dialog (InDesign Style Options 방식).
 * 확인 시 변경된 필드만 delta patch로 일괄 반영한다.
 */
export function TextStyleDialog({
  textStyle: textStyleProp,
  onTextStyleChange,
  paragraphStyle: paragraphStyleProp,
  onParagraphStyleChange,
  textFrameFrameCount,
  open,
  onOpenChange,
  selectionKey,
  styleName: styleNameProp,
  styleNameMixed = false,
  styleNameOverride = false,
  styleOptions: styleOptionsProp,
  onStyleNameChange,
  onClearParagraphOverrides,
  onRedefineParagraphStyle,
  characterStyleName: characterStyleNameProp,
  characterStyleNameMixed = false,
  characterStyleNameOverride = false,
  characterStyleDisabled = true,
  characterStyleOptions: characterStyleOptionsProp,
  onCharacterStyleNameChange,
  onClearCharacterOverrides,
  onRedefineCharacterStyle,
}: TextStyleDialogProps): React.ReactElement {
  const textStyleDisabled = textStyleProp === undefined;
  const paragraphStyleDisabled = paragraphStyleProp === undefined;
  const { styleAndColorEditing: styleAndColorEditingFlag } = useEditorFeatures();
  const styleAndColorEditing = styleAndColorEditingFlag !== false;
  const docResources = useDocumentResources();

  const { fontOptions, colorOptions } = usePageStyleOptions(open);

  const resolvedStyleOptions = React.useMemo<StyleOptionItem[]>(() => {
    if (styleOptionsProp !== undefined) return [...styleOptionsProp];
    return [...docResources.styles]
      .filter((s) => s.type !== 'character')
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name))
      .map((s) => ({ value: s.name, label: s.name }));
  }, [styleOptionsProp, docResources.styles]);

  const resolvedCharacterStyleOptions = React.useMemo<StyleOptionItem[]>(() => {
    if (characterStyleOptionsProp !== undefined) return [...characterStyleOptionsProp];
    return [...docResources.styles]
      .filter((s) => s.type === 'character')
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name))
      .map((s) => ({ value: s.name, label: s.name }));
  }, [characterStyleOptionsProp, docResources.styles]);

  const [localTextStyle, setLocalTextStyle] = React.useState<PartialTextStyle>(() => ({ ...textStyleProp ?? {} }));
  const [localParagraphStyle, setLocalParagraphStyle] = React.useState<PartialParagraphStyle>(() => ({ ...paragraphStyleProp ?? {} }));
  const [localStyleName, setLocalStyleName] = React.useState<string | null | undefined>(styleNameProp);
  const [localStyleNameMixed, setLocalStyleNameMixed] = React.useState<boolean>(styleNameMixed);
  const [localCharStyleName, setLocalCharStyleName] = React.useState<string | null | undefined>(characterStyleNameProp);
  const [localCharStyleNameMixed, setLocalCharStyleNameMixed] = React.useState<boolean>(characterStyleNameMixed);

  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevTextStyleRef = React.useRef(textStyleProp);
  const prevParagraphStyleRef = React.useRef(paragraphStyleProp);
  const seededTextFieldsRef = React.useRef<SeededFieldMap>(extractSeededFields(textStyleProp));
  const seededTextFrameFieldsRef = React.useRef<SeededFieldMap>(extractSeededFields(paragraphStyleProp));

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    const textStyleChanged = prevTextStyleRef.current !== textStyleProp;
    const paragraphStyleChanged = prevParagraphStyleRef.current !== paragraphStyleProp;
    if (!openChanged && !keyChanged && !textStyleChanged && !paragraphStyleChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    prevTextStyleRef.current = textStyleProp;
    prevParagraphStyleRef.current = paragraphStyleProp;
    seededTextFieldsRef.current = extractSeededFields(textStyleProp);
    seededTextFrameFieldsRef.current = extractSeededFields(paragraphStyleProp);
    setLocalTextStyle({ ...textStyleProp ?? {} });
    setLocalParagraphStyle({ ...paragraphStyleProp ?? {} });
    setLocalStyleName(styleNameProp);
    setLocalStyleNameMixed(styleNameMixed);
    setLocalCharStyleName(characterStyleNameProp);
    setLocalCharStyleNameMixed(characterStyleNameMixed);
  }, [
    open,
    selectionKey,
    textStyleProp,
    paragraphStyleProp,
    styleNameProp,
    styleNameMixed,
    characterStyleNameProp,
    characterStyleNameMixed,
  ]);

  const handleConfirm = React.useCallback((): void => {
    const seeded = seededTextFieldsRef.current;
    const seededTextFrame = seededTextFrameFieldsRef.current;
    const textPatch: PartialTextStyle = {};
    const paragraphPatch: PartialParagraphStyle = {};

    const collectTextDelta = (field: string, next: string | number | boolean | undefined): void => {
      if (seeded[field] === next) return;
      (textPatch as Record<string, string | number | boolean | undefined>)[field] = next;
    };

    const collectTextFrameDelta = (field: string, next: unknown): void => {
      if (seededTextFrame[field] === next) return;
      (paragraphPatch as Record<string, unknown>)[field] = next;
    };

    collectTextDelta('fontFamily', localTextStyle.fontFamily);
    collectTextDelta('fontWeight', localTextStyle.fontWeight);
    collectTextDelta('fontStyle', localTextStyle.fontStyle);
    collectTextDelta('fontSize', localTextStyle.fontSize);
    collectTextDelta('letterSpacing', localTextStyle.letterSpacing);
    collectTextDelta('widthRatio', localTextStyle.widthRatio);
    collectTextDelta('spaceRatio', localTextStyle.spaceRatio);
    collectTextDelta('color', localTextStyle.color);
    collectTextDelta('underline', localTextStyle.underline);
    collectTextDelta('underlineColor', localTextStyle.underlineColor);
    collectTextDelta('breakline', localTextStyle.breakline);
    collectTextDelta('breaklineColor', localTextStyle.breaklineColor);
    collectTextDelta('outline', localTextStyle.outline);
    collectTextDelta('outlineColor', localTextStyle.outlineColor);

    collectTextFrameDelta('lineGap', localParagraphStyle.lineGap);
    collectTextFrameDelta('lineGapMode', localParagraphStyle.lineGapMode);
    collectTextFrameDelta('textAlign', localParagraphStyle.textAlign);
    collectTextFrameDelta('verticalAlign', localParagraphStyle.verticalAlign);
    collectTextFrameDelta('hangingPunctuation', localParagraphStyle.hangingPunctuation);
    collectTextFrameDelta('wordWrap', localParagraphStyle.wordWrap);
    collectTextFrameDelta('spaceBefore', localParagraphStyle.spaceBefore);
    collectTextFrameDelta('spaceAfter', localParagraphStyle.spaceAfter);
    collectTextFrameDelta('leftIndent', localParagraphStyle.leftIndent);
    collectTextFrameDelta('rightIndent', localParagraphStyle.rightIndent);
    collectTextFrameDelta('firstLineIndent', localParagraphStyle.firstLineIndent);
    collectTextFrameDelta('listStyle', localParagraphStyle.listStyle);

    if (onStyleNameChange && !localStyleNameMixed && localStyleName !== styleNameProp) {
      onStyleNameChange(localStyleName ?? null);
    }
    if (onCharacterStyleNameChange && !characterStyleDisabled && !localCharStyleNameMixed && localCharStyleName !== characterStyleNameProp) {
      onCharacterStyleNameChange(localCharStyleName ?? null);
    }
    if (Object.keys(textPatch).length > 0) {
      onTextStyleChange(textPatch);
    }
    if (Object.keys(paragraphPatch).length > 0) {
      onParagraphStyleChange(paragraphPatch);
    }

    onOpenChange(false);
  }, [
    localTextStyle,
    localParagraphStyle,
    localStyleName,
    localStyleNameMixed,
    styleNameProp,
    onStyleNameChange,
    localCharStyleName,
    localCharStyleNameMixed,
    characterStyleNameProp,
    characterStyleDisabled,
    onCharacterStyleNameChange,
    onTextStyleChange,
    onParagraphStyleChange,
    onOpenChange,
  ]);

  const showParagraphStyleHeader = onStyleNameChange !== undefined && (resolvedStyleOptions.length > 0 || localStyleName !== undefined);
  const showCharacterStyleHeader = onCharacterStyleNameChange !== undefined && (resolvedCharacterStyleOptions.length > 0 || localCharStyleName !== undefined);
  const showStyleHeader = showParagraphStyleHeader || showCharacterStyleHeader;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            텍스트 속성
          </DialogTitle>
        </DialogHeader>

        <TextStyleCategoryEditor
          textStyle={localTextStyle}
          paragraphStyle={localParagraphStyle}
          onTextStyleChange={(patch) => {
            setLocalTextStyle((prev) => applyStylePatch(prev as Record<string, unknown>, patch as Record<string, unknown>) as PartialTextStyle);
          }}
          onParagraphStyleChange={(patch) => {
            setLocalParagraphStyle((prev) => applyStylePatch(prev as Record<string, unknown>, patch as Record<string, unknown>) as PartialParagraphStyle);
          }}
          fontOptions={fontOptions}
          colorOptions={colorOptions}
          disabled={textStyleDisabled}
          paragraphDisabled={paragraphStyleDisabled}
          allowUnset={textFrameFrameCount !== 1}
          headerSlot={
            showStyleHeader ? (
              <div className="grid grid-cols-2 gap-3">
                {showParagraphStyleHeader && (
                  <NamedStyleSelector
                    label="단락 스타일"
                    options={resolvedStyleOptions}
                    styleName={localStyleName}
                    mixed={localStyleNameMixed}
                    override={styleNameOverride}
                    onStyleNameChange={(name) => {
                      setLocalStyleName(name);
                      setLocalStyleNameMixed(false);
                    }}
                    disabled={textStyleDisabled}
                    showActionsMenu={styleAndColorEditing}
                    {...(onClearParagraphOverrides !== undefined && {
                      onClearOverrides: () => {
                        onClearParagraphOverrides();
                        onOpenChange(false);
                      },
                    })}
                    {...(onRedefineParagraphStyle !== undefined && {
                      onRedefineStyle: () => {
                        onRedefineParagraphStyle();
                        onOpenChange(false);
                      },
                    })}
                    {...(docResources.openNamedStyleDialog !== undefined && {
                      onOpenStyleManager: () =>
                        docResources.openNamedStyleDialog?.('paragraph', localStyleName ?? undefined),
                    })}
                    testIdPrefix="text-style-dialog-named-style"
                  />
                )}
                {showCharacterStyleHeader && (
                  <NamedStyleSelector
                    label="문자 스타일"
                    options={resolvedCharacterStyleOptions}
                    styleName={localCharStyleName}
                    mixed={localCharStyleNameMixed}
                    override={characterStyleNameOverride}
                    onStyleNameChange={(name) => {
                      setLocalCharStyleName(name);
                      setLocalCharStyleNameMixed(false);
                    }}
                    disabled={characterStyleDisabled}
                    styleType="character"
                    showActionsMenu={styleAndColorEditing}
                    {...(onClearCharacterOverrides !== undefined && {
                      onClearOverrides: () => {
                        onClearCharacterOverrides();
                        onOpenChange(false);
                      },
                    })}
                    {...(onRedefineCharacterStyle !== undefined && {
                      onRedefineStyle: () => {
                        onRedefineCharacterStyle();
                        onOpenChange(false);
                      },
                    })}
                    {...(docResources.openNamedStyleDialog !== undefined && {
                      onOpenStyleManager: () =>
                        docResources.openNamedStyleDialog?.('character', localCharStyleName ?? undefined),
                    })}
                    testIdPrefix="text-style-dialog-character-style"
                  />
                )}
              </div>
            ) : undefined
          }
        />

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
