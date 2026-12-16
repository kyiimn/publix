import * as React from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  RibbonGroup,
  RibbonGrid,
  RibbonLabelButton,
} from '@publix/ui';
import { Anchor, BookMarked, BookOpen, Link2, ListTree, Settings2 } from 'lucide-react';
import { useEditorFeatures } from '../features/features-context';

export type LongDocRibbonGroupProps = {
  isTextEditing: boolean;
  noteFocused?: boolean;
  onOpenTocDialog?: () => void;
  onUpdateToc?: () => void;
  onOpenTocStyles?: () => void;
  onInsertFootnote?: () => void;
  onInsertEndnote?: () => void;
  onOpenFootnoteOptions?: () => void;
  onOpenEndnoteOptions?: () => void;
  onConvertFootnotesToEndnotes?: () => void;
  onConvertEndnotesToFootnotes?: () => void;
  onOpenCrossRefInsert?: () => void;
  onUpdateAllCrossRefs?: () => void;
  onInsertTextAnchor?: () => void;
  onOpenIndexReference?: () => void;
  onOpenIndexGenerate?: () => void;
};

/**
 * 텍스트 탭의 장문(목차·각주·미주·상호 참조·색인) 리본 그룹.
 *
 * 2×3 그리드로 배치한다(목차·각주 / 색인·미주 / 상호 참조·주석 설정).
 * 목차·색인·상호 참조·주석 설정은 아이콘+라벨 드롭다운 버튼,
 * 각주·미주는 아이콘+라벨 삽입 버튼이다.
 */
export const LongDocRibbonGroup: React.FC<LongDocRibbonGroupProps> = ({
  isTextEditing,
  noteFocused = false,
  onOpenTocDialog,
  onUpdateToc,
  onOpenTocStyles,
  onInsertFootnote,
  onInsertEndnote,
  onOpenFootnoteOptions,
  onOpenEndnoteOptions,
  onConvertFootnotesToEndnotes,
  onConvertEndnotesToFootnotes,
  onOpenCrossRefInsert,
  onUpdateAllCrossRefs,
  onInsertTextAnchor,
  onOpenIndexReference,
  onOpenIndexGenerate,
}) => {
  const features = useEditorFeatures();
  const tocEnabled = features.toc;
  const footnotesEnabled = features.footnotes;
  const xrefEnabled = features.crossReferences;
  const indexEnabled = features.index;

  if (!tocEnabled && !footnotesEnabled && !xrefEnabled && !indexEnabled) {
    return null;
  }

  const bodyInsertDisabled = !isTextEditing || noteFocused;

  return (
    <RibbonGroup label="참조">
      <RibbonGrid cols={2}>
        {tocEnabled && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={(props) => (
                <RibbonLabelButton
                  {...props}
                  icon={<ListTree className="size-4" />}
                  label="목차"
                  chevron
                />
              )}
            />
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => onOpenTocDialog?.()}>
                목차 생성…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onUpdateToc?.()}>
                목차 업데이트
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onOpenTocStyles?.()}>
                목차 스타일…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {footnotesEnabled && (
          <RibbonLabelButton
            icon={<BookMarked className="size-4" />}
            label="각주"
            disabled={bodyInsertDisabled}
            onClick={() => onInsertFootnote?.()}
          />
        )}

        {indexEnabled && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={(props) => (
                <RibbonLabelButton
                  {...props}
                  icon={<BookOpen className="size-4" />}
                  label="색인"
                  chevron
                />
              )}
            />
            <DropdownMenuContent align="start">
              <DropdownMenuItem disabled={bodyInsertDisabled} onClick={() => onOpenIndexReference?.()}>
                색인 항목 추가…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onOpenIndexGenerate?.()}>
                색인 생성 / 갱신…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {footnotesEnabled && (
          <RibbonLabelButton
            icon={<BookMarked className="size-4" />}
            label="미주"
            disabled={bodyInsertDisabled}
            onClick={() => onInsertEndnote?.()}
          />
        )}

        {xrefEnabled && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={(props) => (
                <RibbonLabelButton
                  {...props}
                  icon={<Link2 className="size-4" />}
                  label="상호 참조"
                  chevron
                />
              )}
            />
            <DropdownMenuContent align="start">
              <DropdownMenuItem disabled={bodyInsertDisabled} onClick={() => onOpenCrossRefInsert?.()}>
                상호 참조 삽입…
              </DropdownMenuItem>
              <DropdownMenuItem disabled={bodyInsertDisabled} onClick={() => onInsertTextAnchor?.()}>
                <Anchor className="mr-1.5 size-3.5" />
                텍스트 앵커 삽입
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onUpdateAllCrossRefs?.()}>
                모든 상호 참조 갱신
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {footnotesEnabled && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={(props) => (
                <RibbonLabelButton
                  {...props}
                  icon={<Settings2 className="size-4" />}
                  label="주석 설정"
                  chevron
                />
              )}
            />
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => onOpenFootnoteOptions?.()}>
                문서 각주 옵션…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onOpenEndnoteOptions?.()}>
                문서 미주 옵션…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={noteFocused} onClick={() => onConvertFootnotesToEndnotes?.()}>
                각주를 미주로 변환
              </DropdownMenuItem>
              <DropdownMenuItem disabled={noteFocused} onClick={() => onConvertEndnotesToFootnotes?.()}>
                미주를 각주로 변환
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </RibbonGrid>
    </RibbonGroup>
  );
};
