import * as React from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  RibbonGroup,
  RibbonLargeButton,
} from '@publix/ui';
import { Anchor, BookMarked, BookOpen, Link2, ListTree, Settings2 } from 'lucide-react';
import { useEditorFeatures } from '../features/features-context';

export type LongDocRibbonGroupProps = {
  isTextEditing: boolean;
  noteFocused?: boolean;
  onOpenTocDialog?: () => void;
  onUpdateToc?: () => void;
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
 */
export const LongDocRibbonGroup: React.FC<LongDocRibbonGroupProps> = ({
  isTextEditing,
  noteFocused = false,
  onOpenTocDialog,
  onUpdateToc,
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

  const preventFocus = (e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
  };

  const bodyInsertDisabled = !isTextEditing || noteFocused;

  return (
    <RibbonGroup label="참조">
      <div className="flex items-center gap-0.5">
        {tocEnabled && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <RibbonLargeButton
                  icon={<ListTree className="size-4" />}
                  label="목차"
                  onMouseDown={preventFocus}
                />
              }
            />
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => onOpenTocDialog?.()}>
                목차 생성 / 스타일…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onUpdateToc?.()}>
                목차 업데이트
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {xrefEnabled && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <RibbonLargeButton
                  icon={<Link2 className="size-4" />}
                  label="상호 참조"
                  onMouseDown={preventFocus}
                />
              }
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

        {indexEnabled && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <RibbonLargeButton
                  icon={<BookOpen className="size-4" />}
                  label="색인"
                  onMouseDown={preventFocus}
                />
              }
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
          <>
            <RibbonLargeButton
              icon={<BookMarked className="size-4" />}
              label="각주"
              disabled={bodyInsertDisabled}
              onMouseDown={preventFocus}
              onClick={() => onInsertFootnote?.()}
            />
            <RibbonLargeButton
              icon={<BookMarked className="size-4" />}
              label="미주"
              disabled={bodyInsertDisabled}
              onMouseDown={preventFocus}
              onClick={() => onInsertEndnote?.()}
            />
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <RibbonLargeButton
                    icon={<Settings2 className="size-4" />}
                    label="주석 설정"
                    onMouseDown={preventFocus}
                  />
                }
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
          </>
        )}
      </div>
    </RibbonGroup>
  );
};
